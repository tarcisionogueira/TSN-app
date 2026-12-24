import React, { useState, useEffect, useCallback, useRef } from 'react';
import { hrefDoc } from '../utils/documento';
import { useLocation, useNavigate, useParams } from 'react-router-dom';
import {
  FileText, Loader2, CheckCircle2, AlertTriangle,
  BarChart3, TrendingUp, ShieldAlert, Gavel, DollarSign, Download,
  Calendar, Video, MessageSquare, ChevronDown, ChevronUp,
  Lock, ExternalLink,
  Check, Send, ClipboardList, Save, Upload, Sparkles, Scale,
  Copy, Link2,
} from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { supabase } from '../utils/supabase';
import { assinarAnexos, ANEXO_COM_ARQUIVO } from '../utils/docUrl';
import { apiCall } from '../utils/apiCall';
import { maskMoedaDigitando } from '../utils/moeda';
import { useIsMobile } from '../utils/useIsMobile';
import AgendarReuniao from '../components/AgendarReuniao';
import GuiaPosArrematacao from '../components/GuiaPosArrematacao';
import ServicosCartorio from '../components/ServicosCartorio';
import FinanciamentoTracker from '../components/FinanciamentoTracker';
import EnviarEmailCasoLote from '../components/EnviarEmailCasoLote';
import DocumentosCaso from '../components/DocumentosCaso';
import ParcelasCaso from '../components/ParcelasCaso';
import AcompanhamentoJuridicoCaso from '../components/AcompanhamentoJuridicoCaso';
import AndamentoProcessoCaso from '../components/AndamentoProcessoCaso';
import EmailsDoCaso from '../components/EmailsDoCaso';
import { ACEITA_DOCUMENTO } from '../utils/arquivo';
import { honorarioExito } from '../utils/honorarioFaixas';

// ─── Estilos base ────────────────────────────────────────────────────────────
const card = { background:'white', borderRadius:16, border:'1px solid #e2e8f0', padding:'20px 22px', boxShadow:'0 1px 4px rgba(0,0,0,0.04)' };
const inp = { width:'100%', padding:'9px 11px', border:'1px solid #e2e8f0', borderRadius:8, fontSize:13, background:'white', color:'#111111', boxSizing:'border-box' };
const lbl = { fontSize:10, fontWeight:700, color:'#64748b', display:'block', marginBottom:5, textTransform:'uppercase', letterSpacing:0.5 };
const btn = (color='#0D63DB') => ({ padding:'10px 20px', background:color, color:'white', border:'none', borderRadius:10, fontWeight:700, fontSize:13, cursor:'pointer' });

const fmt = (v) => v ? 'R$ ' + Number(v).toLocaleString('pt-BR', { minimumFractionDigits:2, maximumFractionDigits:2 }) : '—';
const fmtDate = (d) => d ? new Date(d).toLocaleDateString('pt-BR', { day:'2-digit', month:'2-digit', year:'numeric', hour:'2-digit', minute:'2-digit' }) : '—';
const mesRef = () => { const d = new Date(); return new Date(d.getFullYear(), d.getMonth(), 1).toISOString().slice(0,10); };

// ─── Cotas por plano ─────────────────────────────────────────────────────────
// mercado = relatórios mercadológico + viabilidade financeira
// documental = relatórios análise documental e jurídica
// O analista pode conceder +2 de cada tipo manualmente (extras_mercado / extras_documental)
// 19/08: os números abaixo divergiam do banco (explorador 5 vs 3; top2/assessorado/clube 15
// vs 10; consultor 999 vs 5) — a 5ª cópia da tabela que `src/utils/cotaAnalise.js` existe
// para matar. Alinhados a `limite_ia` (migração cota_10_10_3_grandfather). Este objeto é só
// o DEFAULT local do fluxo do caso (linhas já gravadas em `cotas_analise` mantêm o limite
// delas); quem decide de verdade é o servidor. Reuniões não existem em `minhas_cotas`, por
// isso a tabela local sobrevive — não recopiar em tela nova.
const COTAS_PLANO = {
  explorador: { mercado:3,   documental:0,  reunioes:0 },
  top2:       { mercado:10,  documental:10, reunioes:2 },
  assessorado:{ mercado:10,  documental:10, reunioes:2 },
  clube:      { mercado:10,  documental:10, reunioes:4 },
  analista:   { mercado:100, documental:100, reunioes:999 },
  advogado:   { mercado:100, documental:100, reunioes:999 },
  admin:      { mercado:999, documental:999, reunioes:999 },
  consultor:  { mercado:5,   documental:5,  reunioes:0 },
};

const PLANOS_JURIDICO = ['assessorado','clube','analista','advogado','admin'];

const TIPOS_ANALISE = [
  { tipo:'mercadologica',      label:'Análise de Mercado',        icon:BarChart3,    desc:'Avaliação de valor de mercado, comparativos e tendências regionais' },
  { tipo:'financeira',         label:'Viabilidade Financeira',    icon:TrendingUp,   desc:'ROI, teto de lance, cenários de revenda e locação' },
  { tipo:'fluxo_caixa',        label:'Fluxo de Caixa 12 meses',  icon:DollarSign,   desc:'Projeção mensal de receitas e despesas pós-arrematação' },
  { tipo:'juridica_preliminar',label:'Viabilidade Jurídica Prévia', icon:ShieldAlert, desc:'Consulta CNJ, débitos, ônus e riscos jurídicos identificados' },
];

const STATUS_ETAPA_LABEL = {
  analise_solicitada:'Análise Solicitada', analises_prontas:'Relatórios Prontos',
  reuniao_agendada:'Reunião Agendada', reuniao_realizada:'Reunião Realizada',
  juridico_solicitado:'Jurídico Solicitado', juridico_concluido:'Parecer Jurídico Pronto',
  segunda_reuniao:'2ª Reunião Agendada', arrematado:'Imóvel Arrematado',
  honorarios_pagos:'Honorários Pagos', procuracao_assinada:'Procuração Assinada',
  pos_arrematacao:'Pós-Arrematação', concluido:'Concluído', descartado:'Operação Descartada',
};

const STATUS_JOB_COLOR = { aguardando:'#f59e0b', processando:'#3b82f6', concluido:'#10b981', falha_parcial:'#f59e0b', falha:'#ef4444' };
const STATUS_JOB_LABEL = { aguardando:'Aguardando', processando:'Processando', concluido:'Concluído', falha_parcial:'Atenção', falha:'Falha' };

const RISCO_COLOR = { baixo:'#10b981', medio:'#f59e0b', alto:'#ef4444' };
const PARECER_COLOR = { recomendo:'#10b981', recomendo_ressalvas:'#f59e0b', nao_recomendo:'#ef4444' };
const PARECER_LABEL = { recomendo:'Recomendo', recomendo_ressalvas:'Recomendo com Ressalvas', nao_recomendo:'Não Recomendo' };

// ─── Badge ───────────────────────────────────────────────────────────────────
function Badge({ label, color='#64748b', bg='#f1f5f9' }) {
  return <span style={{ fontSize:10, fontWeight:700, padding:'3px 8px', borderRadius:20, background:bg, color, display:'inline-block' }}>{label}</span>;
}

// ─── Timeline de etapas ───────────────────────────────────────────────────────
function EtapaTimeline({ status }) {
  const etapas = [
    'analise_solicitada','analises_prontas','reuniao_agendada','reuniao_realizada',
    'juridico_solicitado','juridico_concluido','segunda_reuniao','arrematado',
    'honorarios_pagos','procuracao_assinada','pos_arrematacao'
  ];
  const idx = etapas.indexOf(status);
  return (
    <div style={{ display:'flex', gap:4, alignItems:'center', flexWrap:'wrap' }}>
      {etapas.map((e, i) => (
        <React.Fragment key={e}>
          <div style={{
            width:10, height:10, borderRadius:'50%',
            background: i < idx ? '#10b981' : i === idx ? '#0D63DB' : '#e2e8f0',
            flexShrink:0,
            title: STATUS_ETAPA_LABEL[e],
          }} title={STATUS_ETAPA_LABEL[e]} />
          {i < etapas.length-1 && <div style={{ flex:1, minWidth:4, height:2, background: i < idx ? '#10b981' : '#e2e8f0' }} />}
        </React.Fragment>
      ))}
    </div>
  );
}

// ─── Card de análise ──────────────────────────────────────────────────────────
function AnaliseCard({ info, job, relatorio, onSolicitar, solicitando, podeSolicitar }) {
  const [open, setOpen] = useState(false);
  const Icon = info.icon;

  const statusColor = job ? STATUS_JOB_COLOR[job.status] : '#94a3b8';
  const statusLabel = job ? STATUS_JOB_LABEL[job.status] : 'Não solicitada';

  return (
    <div style={{ ...card, padding:'16px 18px' }}>
      <div style={{ display:'flex', alignItems:'flex-start', gap:12 }}>
        <div style={{ width:38, height:38, borderRadius:10, background: job?.status==='concluido' ? '#ecfdf5' : '#f1f5f9', display:'flex', alignItems:'center', justifyContent:'center', flexShrink:0 }}>
          <Icon size={18} color={job?.status==='concluido' ? '#10b981' : '#64748b'} />
        </div>
        <div style={{ flex:1, minWidth:0 }}>
          <div style={{ display:'flex', alignItems:'center', gap:8, flexWrap:'wrap' }}>
            <span style={{ fontWeight:800, fontSize:14, color:'#111111' }}>{info.label}</span>
            <Badge label={statusLabel} color={statusColor} bg={statusColor+'18'} />
            {job?.status === 'concluido' && relatorio && (
              <button onClick={() => setOpen(o=>!o)} style={{ background:'none', border:'none', color:'#0D63DB', fontSize:12, fontWeight:700, cursor:'pointer', display:'flex', alignItems:'center', gap:4 }}>
                {open ? 'Ocultar' : 'Ver relatório'} {open ? <ChevronUp size={12}/> : <ChevronDown size={12}/>}
              </button>
            )}
          </div>
          <div style={{ fontSize:12, color:'#64748b', marginTop:3 }}>{info.desc}</div>
          {job && job.status !== 'concluido' && (
            <div style={{ fontSize:11, color:'#94a3b8', marginTop:4 }}>
              {job.status === 'aguardando' && 'Na fila, prazo de 48h para conclusão'}
              {job.status === 'processando' && 'Analisando dados...'}
              {job.status === 'falha' && `Erro: ${job.erro_msg || 'Falha no processamento'}`}
              {job.status === 'falha_parcial' && 'Concluído com informações parciais'}
            </div>
          )}
        </div>
        {!job && podeSolicitar && (
          <button onClick={onSolicitar} disabled={solicitando} style={{ ...btn(), fontSize:12, padding:'7px 14px', flexShrink:0, opacity: solicitando?0.6:1 }}>
            {solicitando ? <Loader2 size={13} style={{animation:'spin 1s linear infinite'}}/> : 'Solicitar'}
          </button>
        )}
        {!job && !podeSolicitar && (
          <div style={{ display:'flex', alignItems:'center', gap:4, color:'#94a3b8', fontSize:11 }}>
            <Lock size={12}/>Cota esgotada
          </div>
        )}
      </div>
      {open && relatorio && (
        <div style={{ marginTop:16, padding:'14px', background:'#f8fafc', borderRadius:10, border:'1px solid #e2e8f0' }}>
          <div style={{ fontSize:12, color:'#475569', lineHeight:1.7, whiteSpace:'pre-wrap' }}>
            {relatorio.conteudo_md}
          </div>
          {relatorio.incompleto && (
            <div style={{ marginTop:10, padding:'8px 12px', background:'#fef3c7', borderRadius:8, fontSize:11, color:'#92400e' }}>
              <AlertTriangle size={12} style={{marginRight:4,verticalAlign:'middle'}}/> Relatório parcial, algumas seções não puderam ser obtidas.
            </div>
          )}
          <button onClick={() => window.print()} style={{ ...btn('#64748b'), fontSize:11, padding:'6px 12px', marginTop:10 }}>
            <Download size={12} style={{marginRight:5,verticalAlign:'middle'}}/>Imprimir / Salvar PDF
          </button>
        </div>
      )}
    </div>
  );
}

// ─── Análise jurídica automática (IA) — apenas equipe ─────────────────────────
const scoreColor = (s) => s >= 70 ? '#10b981' : s >= 40 ? '#f59e0b' : '#ef4444';

function ScorePill({ label, valor }) {
  if (valor == null) return null;
  const c = scoreColor(valor);
  return (
    <div style={{ padding:'8px 14px', borderRadius:10, background:c+'18', border:`1px solid ${c}40`, minWidth:120 }}>
      <div style={{ fontSize:10, fontWeight:700, color:'#64748b', marginBottom:2 }}>{label}</div>
      <div style={{ fontSize:20, fontWeight:900, color:c }}>{valor}<span style={{ fontSize:11, color:'#94a3b8', fontWeight:700 }}> /100</span></div>
    </div>
  );
}

// Linha de upload de um documento (matrícula ou edital)
function DocUploadRow({ tipo, label, anexo, enviando, onArquivo }) {
  const ref = useRef(null);
  const aceitos = ACEITA_DOCUMENTO; // 02/10: lista única (servidor lê foto, PDF, Word e texto)
  return (
    <div style={{ display:'flex', alignItems:'center', gap:10, flexWrap:'wrap', padding:'10px 12px', background:'#f8fafc', borderRadius:10, border:'1px solid #e2e8f0' }}>
      <div style={{ width:30, height:30, borderRadius:8, background: anexo ? '#ecfdf5' : '#eef2f7', display:'flex', alignItems:'center', justifyContent:'center', flexShrink:0 }}>
        {anexo ? <CheckCircle2 size={15} color="#10b981"/> : <FileText size={15} color="#94a3b8"/>}
      </div>
      <div style={{ flex:'1 1 100px', minWidth:0 }}>
        <div style={{ fontSize:13, fontWeight:700, color:'#111111' }}>{label}</div>
        <div style={{ fontSize:11, color: anexo ? '#10b981' : '#94a3b8', overflow:'hidden', textOverflow:'ellipsis', whiteSpace:'nowrap' }}>
          {anexo ? `Anexado: ${anexo.nome}` : 'Nenhum arquivo (PDF, JPG ou PNG)'}
        </div>
      </div>
      <input
        ref={ref} type="file" accept={aceitos} style={{ display:'none' }}
        onChange={(e) => { const f = e.target.files?.[0]; if (f) onArquivo(tipo, f); e.target.value=''; }}
      />
      <button
        onClick={() => ref.current?.click()}
        disabled={!!enviando}
        style={{ ...btn(anexo ? '#64748b' : '#0D63DB'), fontSize:12, padding:'7px 12px', flexShrink:0, opacity: enviando?0.6:1, display:'flex', alignItems:'center', gap:6 }}
      >
        {enviando === tipo
          ? <Loader2 size={13} style={{ animation:'spin 1s linear infinite' }}/>
          : <Upload size={13}/>}
        {anexo ? 'Substituir' : 'Anexar'}
      </button>
    </div>
  );
}

function AnaliseAutomatica({ casoId, imovelId, relatorioInicial, onConcluido, linkLeilao, arrematado }) {
  const [anexos, setAnexos] = useState([]);
  const [enviando, setEnviando] = useState(null);   // 'matricula' | 'edital' | null
  const [gerando, setGerando] = useState(false);
  const [erro, setErro] = useState('');
  const [res, setRes] = useState(relatorioInicial?.conteudo_json || null);
  const [parecerMd, setParecerMd] = useState(relatorioInicial?.conteudo_md || '');
  const [aberto, setAberto] = useState(false);

  const carregarAnexos = useCallback(async () => {
    if (!imovelId) return;
    const { data, error } = await supabase.from('imovel_anexos')
      .select('id,tipo,nome,url,criado_em')
      .eq('imovel_id', imovelId)
      .or(ANEXO_COM_ARQUIVO)
      // `carta_arrematacao` e `matricula_registrada` (29/08): documentos do fim da assessoria (desde 15/12
      // quem conclui são as datas de posse e registro do caso). Sem entrarem aqui,
      // a tela nunca mostraria que já foram anexados — e o anexo existente apareceria como
      // faltando, convidando a equipe a subir de novo.
      // `documento_caso` (30/11): documentos da arrematação que chegaram por e-mail (advogado, cartório, leiloeiro),
      // levados da pasta interna do caso para cá por caso_documentos_distribuir(). A RLS só mostra ao arrematante.
      .in('tipo', ['matricula', 'edital', 'regras_venda', 'outro', 'carta_arrematacao', 'matricula_registrada', 'documento_caso']);
    // 19/10 (forma 2): erro de leitura esvaziava a lista e mostrava carta/matrícula "faltando". Mantém a anterior.
    if (error) { console.error('[caso] leitura dos anexos falhou:', error.message); return; }
    // Re-assina os docs guardados (o url gravado é signed de 1h e expira).
    setAnexos(await assinarAnexos(data || []));
  }, [imovelId]);

  useEffect(() => { carregarAnexos(); }, [carregarAnexos]);

  const anexoDe = (tipo) => anexos.find(a => a.tipo === tipo);
  const extras = anexos.filter(a => !['matricula', 'edital', 'carta_arrematacao', 'matricula_registrada'].includes(a.tipo));

  const enviarArquivo = async (tipo, file) => {
    if (!imovelId) { setErro('Imóvel não vinculado ao caso.'); return; }
    setErro(''); setEnviando(tipo);
    try {
      const { data: { session } } = await supabase.auth.getSession();
      const fd = new FormData();
      fd.append('file', file);
      fd.append('imovel_id', imovelId);
      fd.append('tipo', tipo);
      const r = await fetch('/api/upload-anexo', {
        method: 'POST',
        headers: { Authorization: `Bearer ${session?.access_token || ''}` },
        body: fd,
      });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(j.error || 'Falha no upload do documento.');
      await carregarAnexos();
    } catch (e) {
      setErro(e.message);
    } finally {
      setEnviando(null);
    }
  };

  const gerar = async () => {
    setErro(''); setGerando(true);
    try {
      const r = await apiCall('/api/processar-analise', { method:'POST', body: JSON.stringify({ caso_id: casoId }) });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(j.error || 'Falha ao gerar a análise.');
      setRes(j);
      setParecerMd(j.parecer_md || '');
      setAberto(true);
      onConcluido?.();
    } catch (e) {
      setErro(e.message);
    } finally {
      setGerando(false);
    }
  };

  // Normaliza a resposta da API e o conteudo_json salvo (formatos levemente diferentes)
  const v = res || {};
  const scoreJ = v.score_juridico;
  const scoreF = v.score_financeiro;
  const riscos = Array.isArray(v.riscos) ? v.riscos : [];
  const executadoNome = v.executado?.nome ?? (typeof v.executado === 'string' ? v.executado : null);
  const executadoDoc = v.executado?.cpf_cnpj ?? v.executado_cpf_cnpj ?? null;
  const numeroProcesso = v.numero_processo ?? null;
  const sancoesN = Array.isArray(v.sancoes) ? v.sancoes.length : (v.sancoes_encontradas ?? null);
  const incompleto = v.incompleto;
  const temResultado = scoreJ != null || parecerMd;

  const temMatricula = !!anexoDe('matricula');
  const temEdital = !!anexoDe('edital');
  const temAlgum = temMatricula || temEdital;

  return (
    <div style={{ ...card, padding:'16px 18px', border:'1px solid #c7d2fe', background:'#f5f7ff' }}>
      <div style={{ display:'flex', alignItems:'center', gap:10, marginBottom:4 }}>
        <div style={{ width:34, height:34, borderRadius:9, background:'#eef2ff', display:'flex', alignItems:'center', justifyContent:'center', flexShrink:0 }}>
          <Sparkles size={17} color="#4f46e5"/>
        </div>
        <div style={{ flex:1 }}>
          <div style={{ fontWeight:800, fontSize:14, color:'#111111' }}>Análise jurídica automática (IA)</div>
          <div style={{ fontSize:11.5, color:'#64748b' }}>Equipe, anexe matrícula/edital e gere o parecer com score</div>
        </div>
      </div>

      <div style={{ display:'flex', flexDirection:'column', gap:8, marginTop:12 }}>
        {/* Acesso ao leiloeiro para baixar os documentos do lote */}
        {linkLeilao && (
          <a href={linkLeilao} target="_blank" rel="noreferrer" style={{ display:'flex', alignItems:'center', gap:8, padding:'9px 12px', background:'#eff6ff', border:'1px solid #bfdbfe', borderRadius:10, fontSize:12, fontWeight:700, color:'#0D63DB', textDecoration:'none' }}>
            <ExternalLink size={14}/> Acessar no leiloeiro para baixar edital, matrícula e anexos
          </a>
        )}
        <DocUploadRow tipo="matricula" label="Matrícula" anexo={anexoDe('matricula')} enviando={enviando} onArquivo={enviarArquivo}/>
        <DocUploadRow tipo="edital" label="Edital" anexo={anexoDe('edital')} enviando={enviando} onArquivo={enviarArquivo}/>

        {/* ── CARTA E MATRÍCULA REGISTRADA ───────────────────────────────────────────────
            Provam a arrematação e o registro, com linha própria para o tipo não se perder em "outro
            documento". Desde 15/12 (dono) anexar NÃO conclui a assessoria: ela termina com a posse e o
            registro informados no caso (`concluir_assessorias_entregues()` lê essas duas datas).

            Só aparecem DEPOIS do arremate: antes disso não existem, e oferecer campo para
            documento que não pode existir ainda é convite a anexar a coisa errada — a
            matrícula do LEILÃO no lugar da do REGISTRO. */}
        {arrematado && (
          <div style={{ borderTop:'1px dashed #e2e8f0', paddingTop:8, marginTop:2 }}>
            <div style={{ fontSize:11, fontWeight:700, color:'#047857', marginBottom:6 }}>
              Documentos da arrematação e do registro
            </div>
            <DocUploadRow tipo="carta_arrematacao" label="Carta de arrematação" anexo={anexoDe('carta_arrematacao')} enviando={enviando} onArquivo={enviarArquivo}/>
            <div style={{ height:8 }} />
            <DocUploadRow tipo="matricula_registrada" label="Matrícula do registro (pós-transferência)" anexo={anexoDe('matricula_registrada')} enviando={enviando} onArquivo={enviarArquivo}/>
            <div style={{ fontSize:10.5, color:'#94a3b8', marginTop:6, lineHeight:1.45 }}>
              Não é a matrícula do leilão (essa já veio na captura): é a que sai depois de transferido o imóvel.
              {' '}A assessoria é concluída com a posse e a data do registro, informadas no caso.
            </div>
          </div>
        )}

        {/* Documentos adicionais (múltiplos, laudo, ata, regras de venda, etc.) */}
        <div style={{ borderTop:'1px dashed #e2e8f0', paddingTop:8 }}>
          <div style={{ fontSize:11, fontWeight:700, color:'#64748b', marginBottom:6 }}>Outros documentos ({extras.length})</div>
          {extras.map(a => (
            <div key={a.id} style={{ display:'flex', alignItems:'center', gap:8, padding:'5px 0', fontSize:12 }}>
              <FileText size={13} color="#10b981"/>
              <a href={hrefDoc(a.url)} target="_blank" rel="noreferrer" style={{ flex:1, color:'#0D63DB', textDecoration:'none', overflow:'hidden', textOverflow:'ellipsis', whiteSpace:'nowrap' }}>{a.nome}</a>
            </div>
          ))}
          <label style={{ display:'inline-flex', alignItems:'center', gap:6, marginTop:4, padding:'6px 12px', background:'#f1f5f9', border:'1px solid #e2e8f0', borderRadius:8, fontSize:12, fontWeight:700, color:'#475569', cursor: enviando?'default':'pointer', opacity: enviando==='outro'?0.6:1 }}>
            {enviando==='outro' ? <Loader2 size={13} style={{ animation:'spin 1s linear infinite' }}/> : <Upload size={13}/>}
            Anexar documento
            <input type="file" accept={ACEITA_DOCUMENTO} style={{ display:'none' }} disabled={!!enviando}
              onChange={e => { const f = e.target.files?.[0]; if (f) enviarArquivo('outro', f); e.target.value=''; }}/>
          </label>
        </div>
      </div>

      {/* Checklist de conferência, auditoria do que temos e do que a IA validou */}
      <div style={{ marginTop:12, padding:'10px 12px', background:'white', border:'1px solid #e2e8f0', borderRadius:10 }}>
        <div style={{ fontSize:11, fontWeight:800, color:'#334155', textTransform:'uppercase', letterSpacing:0.5, marginBottom:8 }}>Checklist de conferência</div>
        {[
          ['Matrícula anexada', temMatricula],
          ['Edital anexado', temEdital],
          ['Análise da IA completa', temResultado && !incompleto],
        ].map(([l, ok]) => (
          <div key={l} style={{ display:'flex', alignItems:'center', gap:8, fontSize:12, padding:'3px 0', color: ok?'#166534':'#92400e' }}>
            {ok ? <CheckCircle2 size={14} color="#10b981"/> : <AlertTriangle size={14} color="#f59e0b"/>}
            <span>{l}</span>
            <span style={{ marginLeft:'auto', fontWeight:700 }}>{ok ? 'OK' : 'pendente'}</span>
          </div>
        ))}
        {(!temMatricula || !temEdital || (temResultado && incompleto)) && (
          <div style={{ marginTop:8, fontSize:11, color:'#92400e', lineHeight:1.5 }}>
            ⚠️ Falta documento ou a IA não conseguiu ler tudo, <strong>requer conferência humana</strong>. A IA nunca reprova sozinha por falta de dado.
          </div>
        )}
      </div>

      {erro && (
        <div style={{ marginTop:10, padding:'8px 12px', background:'#fef2f2', border:'1px solid #fecaca', borderRadius:8, fontSize:12, color:'#991b1b' }}>
          {erro}
        </div>
      )}

      <button
        onClick={gerar}
        disabled={!temAlgum || gerando}
        style={{ ...btn('#4f46e5'), marginTop:12, width:'100%', display:'flex', alignItems:'center', justifyContent:'center', gap:8, opacity: (!temAlgum || gerando) ? 0.55 : 1, cursor: (!temAlgum || gerando) ? 'not-allowed' : 'pointer' }}
      >
        {gerando ? <Loader2 size={15} style={{ animation:'spin 1s linear infinite' }}/> : <Scale size={15}/>}
        {gerando ? 'Gerando análise...' : (temResultado ? 'Regerar análise' : 'Gerar análise')}
      </button>
      {!temAlgum && (
        <div style={{ fontSize:11, color:'#94a3b8', marginTop:6, textAlign:'center' }}>
          Anexe a matrícula e/ou o edital para liberar a análise.
        </div>
      )}

      {temResultado && (
        <div style={{ marginTop:14, paddingTop:14, borderTop:'1px solid #e2e8f0' }}>
          <div style={{ display:'flex', gap:10, flexWrap:'wrap', marginBottom:12 }}>
            <ScorePill label="SCORE JURÍDICO" valor={scoreJ}/>
            <ScorePill label="SCORE FINANCEIRO" valor={scoreF}/>
          </div>

          <div style={{ display:'grid', gridTemplateColumns:'minmax(0, 1fr) minmax(0, 1fr)', gap:10, marginBottom:12 }}>
            {executadoNome && <div><span style={lbl}>Executado</span><div style={{ fontSize:13, fontWeight:700 }}>{executadoNome}{executadoDoc ? ` · ${executadoDoc}` : ''}</div></div>}
            {numeroProcesso && <div><span style={lbl}>Processo</span><div style={{ fontSize:13, fontWeight:700 }}>{numeroProcesso}</div></div>}
            {sancoesN != null && <div><span style={lbl}>Sanções CEIS/CNEP</span><div style={{ fontSize:13, fontWeight:700, color: sancoesN>0 ? '#ef4444':'#10b981' }}>{sancoesN}</div></div>}
            {riscos.length > 0 && <div><span style={lbl}>Gravames/ônus</span><div style={{ fontSize:13, fontWeight:700, color:'#d97706' }}>{riscos.length}</div></div>}
          </div>

          {riscos.length > 0 && (
            <div style={{ marginBottom:12 }}>
              <span style={lbl}>Riscos identificados</span>
              <ul style={{ margin:'4px 0 0', paddingLeft:18, fontSize:12, color:'#475569', lineHeight:1.6 }}>
                {riscos.map((r, i) => <li key={i}>{r}</li>)}
              </ul>
            </div>
          )}

          {parecerMd && (
            <div>
              <button onClick={() => setAberto(o => !o)} style={{ background:'none', border:'none', color:'#0D63DB', fontSize:12, fontWeight:700, cursor:'pointer', display:'flex', alignItems:'center', gap:4, padding:0 }}>
                {aberto ? 'Ocultar parecer' : 'Ver parecer completo'} {aberto ? <ChevronUp size={12}/> : <ChevronDown size={12}/>}
              </button>
              {aberto && (
                <div style={{ marginTop:10, padding:'14px', background:'white', borderRadius:10, border:'1px solid #e2e8f0', fontSize:12, color:'#475569', lineHeight:1.7, whiteSpace:'pre-wrap', maxHeight:340, overflow:'auto' }}>
                  {parecerMd}
                </div>
              )}
            </div>
          )}

          {incompleto && (
            <div style={{ marginTop:10, padding:'8px 12px', background:'#fef3c7', borderRadius:8, fontSize:11, color:'#92400e' }}>
              <AlertTriangle size={12} style={{ marginRight:4, verticalAlign:'middle' }}/> Análise parcial, algumas seções não puderam ser obtidas.
            </div>
          )}
        </div>
      )}
    </div>
  );
}

// ─── Seção colapsável ─────────────────────────────────────────────────────────
function Secao({ title, icon: Icon, color='#0D63DB', open, onToggle, badge, children, disabled }) {
  return (
    <div style={{ ...card, padding:0, overflow:'hidden', opacity: disabled ? 0.5 : 1 }}>
      <button onClick={disabled ? undefined : onToggle} style={{ width:'100%', padding:'16px 20px', border:'none', background:'white', cursor: disabled ? 'default' : 'pointer', display:'flex', alignItems:'center', gap:12, textAlign:'left' }}>
        <div style={{ width:36, height:36, borderRadius:10, background: open ? color : '#f1f5f9', display:'flex', alignItems:'center', justifyContent:'center', flexShrink:0 }}>
          <Icon size={16} color={open ? 'white' : color}/>
        </div>
        <div style={{ flex:1 }}>
          <div style={{ fontSize:15, fontWeight:800, color: disabled ? '#94a3b8' : '#111111' }}>{title}</div>
          {badge && <div style={{ fontSize:11, color:'#64748b', marginTop:1 }}>{badge}</div>}
        </div>
        {disabled ? <Lock size={14} color="#cbd5e1"/> : open ? <ChevronUp size={15} color="#94a3b8"/> : <ChevronDown size={15} color="#94a3b8"/>}
      </button>
      {open && !disabled && <div style={{ padding:'0 20px 20px', borderTop:'1px solid #f1f5f9' }}>{children}</div>}
    </div>
  );
}

// ─── Componente principal ─────────────────────────────────────────────────────
const dataBrasilia = (d) => new Date(d).toLocaleDateString('pt-BR', { timeZone: 'America/Sao_Paulo' });
const hojeBrasilia = () => new Date(Date.now() - 3 * 3600e3).toISOString().slice(0, 10);

export default function Caso() {
  const { id: casoId } = useParams();
  const location = useLocation();
  const nav = useNavigate();
  const isMobile = useIsMobile();
  const { user, role, roleReal, nome, impersonate, effectiveUserId } = useAuth();

  const imovelInit = location.state?.imovel;

  // ─── Estados gerais ──────────────────────────────────────────────────────
  const [caso, setCaso] = useState(null);
  const [certidoes, setCertidoes] = useState([]);   // certidões recomendadas (raio-X jurídico do laudo)
  const [certStatus, setCertStatus] = useState({}); // { slug: true } — o que já foi obtido
  const [imovelExtra, setImovelExtra] = useState(null); // data_leilao, titulo, url_lote
  const [showAgendar, setShowAgendar] = useState(null); // null | 1 | 2
  const [jobs, setJobs] = useState([]);
  const [relatorios, setRelatorios] = useState([]);
  const [reunioes, setReunioes] = useState([]);
  const [juridica, setJuridica] = useState(null);
  const [arrematacao, setArrematacao] = useState(null);
  // Guia pós-arrematação + Financiamento: só existem DEPOIS de sinalizar o arremate.
  // Botão fixo na tela + popup automático na 1ª vez que o cliente acessa após arrematar.
  const [guiaAberta, setGuiaAberta] = useState(false);
  useEffect(() => {
    const temPos = !!arrematacao || caso?.status_etapa === 'arrematado';
    if (!temPos || !casoId) return;
    const chave = `bidpro_guia_visto_${casoId}`;
    if (!localStorage.getItem(chave)) {
      setGuiaAberta(true);
      try { localStorage.setItem(chave, '1'); } catch { /* ignore */ }
    }
  }, [arrematacao, caso?.status_etapa, casoId]);
  const [procuracao, setProcuracao] = useState(null);
  const [cota, setCota] = useState(null);

  const [loading, setLoading] = useState(true);
  const [erro, setErro] = useState('');
  const [msg, setMsg] = useState('');

  // ─── Controles de UI ─────────────────────────────────────────────────────
  const [secOpen, setSecOpen] = useState({ analises:true, reuniao:false, juridico:false, arr:false, proc:false, chat:false });
  const toggleSec = (k) => setSecOpen(p => ({ ...p, [k]:!p[k] }));

  const [solicitando, setSolicitando] = useState({});

  // ─── Chat ────────────────────────────────────────────────────────────────
  const [msgs, setMsgs] = useState([]);
  const [chatInput, setChatInput] = useState('');
  const [enviando, setEnviando] = useState(false);
  const [chamadoId, setChamadoId] = useState(null);
  const chatRef = useRef(null);

  // ─── Arrematação form ─────────────────────────────────────────────────────
  const [arrForm, setArrForm] = useState({ valor_arrematado:'', documento_url:'', tipo_leilao:'judicial', em_nome_proprio:true, beneficiario_nome:'', beneficiario_cpf:'', beneficiario_qualif:'', beneficiario_endereco:'' });

  // Posse + registro concluem a assessoria deste caso (dono, 15/12), em qualquer ordem. Quem já é
  // Clube/Investidor Pro mantém o plano; assessorado volta ao plano base. Quem decide é o servidor.
  const [posseLoad, setPosseLoad] = useState(false);
  const [registroData, setRegistroData] = useState(null); // null = mostra a data já gravada
  const [posseUpsell, setPosseUpsell] = useState(false); // modal pós-conclusão: oferta o Investidor Pro
  const enviarConclusao = async (extra, feito) => {
    setPosseLoad(true);
    try {
      const r = await apiCall('/api/marcar-posse', { method:'POST', body: JSON.stringify({ caso_id: caso.id, ...extra }) });
      const d = await r.json();
      if (!r.ok || !d.ok) throw new Error(d.error || 'Não foi possível salvar.');
      setCaso(c => ({ ...c, posse_em: d.posse_em, registro_em: d.registro_em, status_etapa: d.status_etapa || c.status_etapa }));
      setRegistroData(null);
      const staff = ['analista','advogado','admin','consultor'].includes(role);
      // A oferta do Investidor Pro é para o CLIENTE: a equipe só recebe a confirmação.
      if (d.concluiu_agora && d.reduziu && !staff) setPosseUpsell(true);
      else if (d.concluiu_agora) alert(`${feito} A assessoria deste imóvel foi concluída.${d.reduziu ? ' A conta do cliente voltou ao plano Explorador.' : ''}`);
      else if (d.concluida) alert(feito);
      else alert(`${feito} Falta ${d.posse_em ? 'o registro' : 'a posse'} para concluir a assessoria.`);
    } catch (e) {
      alert(e.message || 'Não foi possível salvar.');
    } finally { setPosseLoad(false); }
  };
  const marcarPosse = () => {
    const fim = caso.registro_em ? 'O registro já foi informado: com a posse, a assessoria deste imóvel é concluída.' : 'A assessoria segue até o registro do imóvel.';
    if (!window.confirm(`Confirmar a POSSE deste imóvel?\n\n${fim}`)) return;
    enviarConclusao({}, 'Posse confirmada.');
  };
  const salvarRegistro = () => {
    const br = registroData.split('-').reverse().join('/');
    const fim = caso.posse_em && !caso.registro_em ? '\n\nA posse já foi confirmada: com o registro, a assessoria deste imóvel é concluída.' : '';
    if (!window.confirm(`Gravar o registro do imóvel em ${br}?${fim}`)) return;
    enviarConclusao({ registro_em: registroData }, 'Data do registro salva.');
  };
  const [arrFileNome, setArrFileNome] = useState('');
  const [arrFile, setArrFile] = useState(null); // 02/10: o arquivo era ESCOLHIDO e nunca enviado
  const [salvandoArr, setSalvandoArr] = useState(false);
  const [linkHonorarioCopiado, setLinkHonorarioCopiado] = useState(false);

  // ─── Honorários ──────────────────────────────────────────────────────────
  const [honorariosConfig, setHonorariosConfig] = useState({ total_pct:10, admin_pct:4.5, advogado_pct:4.5, analista_pct:1, honorario_minimo:7000 });
  const [monitorExito, setMonitorExito] = useState(null); // distribuição do êxito (só admin)

  // ─── Recebimentos do honorário em partes (17/09) ──────────────────────────
  // Pix recebido fora do sistema, cheque, saldo em cartão pelo link de sempre — cada um
  // vira uma linha justificada em honorarios_recebimentos (api/honorario-recebimento.js).
  const [recebimentos, setRecebimentos] = useState(null); // { total, recebido, saldo_restante, recebimentos:[...] }
  const [carregandoReceb, setCarregandoReceb] = useState(false);
  // Cheque: compensou / voltou / com quem ficou (10/10). Mexe na base do split sobre o líquido.
  const alterarCheque = async (r, acao, em_poder) => {
    if (acao === 'cheque_voltou' && !window.confirm(`Marcar o cheque nº ${r.numero_cheque || ''} como DEVOLVIDO? O valor sai do recebido e o honorário volta a ter saldo a cobrar.`)) return;
    setErroReceb('');
    try {
      const resp = await apiCall('/api/honorario-recebimento', { method: 'PATCH', body: JSON.stringify({ id: r.id, acao, em_poder }) });
      const d = await resp.json().catch(() => ({}));
      if (!resp.ok) throw new Error(d?.error || 'Não foi possível alterar o cheque.');
      await carregarRecebimentos();
    } catch (e) { setErroReceb(e.message || 'Erro ao alterar o cheque.'); }
  };
  const [novoReceb, setNovoReceb] = useState({ metodo: 'pix_externo', valor: '', justificativa: '', comprovante_url: '', banco: '', numero_cheque: '', em_poder: 'plataforma' });
  const [registrandoReceb, setRegistrandoReceb] = useState(false);
  const [erroReceb, setErroReceb] = useState('');

  const carregarRecebimentos = useCallback(async () => {
    if (!arrematacao?.id) return;
    setCarregandoReceb(true);
    try {
      const r = await apiCall(`/api/honorario-recebimento?arrematacao_id=${arrematacao.id}`);
      const d = await r.json().catch(() => null);
      if (r.ok && d) setRecebimentos(d);
    } catch { /* padrao-ok: painel de recebimentos é complementar, falha de leitura não trava a tela do caso */ }
    setCarregandoReceb(false);
  }, [arrematacao?.id]);

  const registrarRecebimentoManual = async (e) => {
    e.preventDefault();
    setErroReceb('');
    const valorNum = parseFloat(String(novoReceb.valor).replace(/\./g,'').replace(',','.')) || 0;
    if (valorNum <= 0) { setErroReceb('Informe um valor válido.'); return; }
    if (novoReceb.justificativa.trim().length < 5) { setErroReceb('Justifique o recebimento (mín. 5 caracteres) — ex.: "Pix recebido direto na conta pessoal em 16/09".'); return; }
    if (novoReceb.metodo === 'cheque' && !novoReceb.banco.trim()) { setErroReceb('Informe o banco do cheque.'); return; }
    if (novoReceb.metodo === 'cheque' && !novoReceb.numero_cheque.trim()) { setErroReceb('Informe o número do cheque.'); return; }
    setRegistrandoReceb(true);
    try {
      const r = await apiCall('/api/honorario-recebimento', {
        method: 'POST',
        body: JSON.stringify({
          arrematacao_id: arrematacao.id, metodo: novoReceb.metodo, valor: valorNum,
          justificativa: novoReceb.justificativa.trim(), comprovante_url: novoReceb.comprovante_url || null,
          banco: novoReceb.metodo === 'cheque' ? novoReceb.banco.trim() : null,
          numero_cheque: novoReceb.metodo === 'cheque' ? novoReceb.numero_cheque.trim() : null,
          em_poder: novoReceb.metodo === 'cheque' ? novoReceb.em_poder : undefined,
        }),
      });
      const d = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(d?.error || 'Não foi possível registrar o recebimento.');
      setNovoReceb({ metodo: 'pix_externo', valor: '', justificativa: '', comprovante_url: '', banco: '', numero_cheque: '', em_poder: 'plataforma' });
      await carregarRecebimentos();
      await carregarCaso();
    } catch (e2) {
      setErroReceb(e2.message || 'Erro ao registrar recebimento.');
    } finally {
      setRegistrandoReceb(false);
    }
  };

  // ─── Procuração ──────────────────────────────────────────────────────────
  const [gerandoProc, setGerandoProc] = useState(false);

  // ─── Reunião: parecer do analista ─────────────────────────────────────────
  const [marcandoReu, setMarcandoReu] = useState(false);
  const [obsReu, setObsReu] = useState('');

  const isAnalista = ['analista','admin'].includes(role);
  const isAdvogado = ['advogado','admin'].includes(role);
  const isStaff    = ['analista','advogado','admin','consultor'].includes(role);
  const isCliente  = !isStaff;
  const podeSolicitarJuridico = PLANOS_JURIDICO.includes(role);

  useEffect(() => {
    if (!isStaff || !arrematacao?.id) return;
    carregarRecebimentos();
  }, [isStaff, arrematacao?.id, carregarRecebimentos]);

  // ─── Escolha do jurídico (só admin) ───────────────────────────────────────
  // 17/09, pedido do dono: hoje o advogado é sorteado entre os ativos; o admin quer
  // poder ESCOLHER pra qual dos jurídicos mandar (hoje são 2). Analista continua no
  // sorteio automático — só admin ganha o seletor.
  const [advogadosAtivos, setAdvogadosAtivos] = useState([]);
  const [advogadoEscolhido, setAdvogadoEscolhido] = useState('');
  useEffect(() => {
    if (role !== 'admin') return;
    let cancel = false;
    supabase.from('perfis').select('id,nome,razao_social,cnpj').eq('role','advogado').eq('ativo', true).order('nome')
      .then(({ data, error }) => {
        if (error) console.error('[caso] advogados ativos:', error.message);
        if (!cancel) setAdvogadosAtivos(data || []);
      });
    return () => { cancel = true; };
  }, [role]);
  // Pré-seleciona o advogado já vinculado ao caso (se houver) assim que a lista carrega.
  useEffect(() => {
    if (role === 'admin' && caso?.advogado_id && !advogadoEscolhido) setAdvogadoEscolhido(caso.advogado_id);
  }, [role, caso?.advogado_id]); // eslint-disable-line react-hooks/exhaustive-deps

  // Monitor do êxito (quem recebe e quanto): só admin, quando há arrematação.
  const [advExito, setAdvExito] = useState('');
  const [salvandoAdvExito, setSalvandoAdvExito] = useState(false);
  const [recarregaMonitor, setRecarregaMonitor] = useState(0);
  useEffect(() => { setAdvExito(arrematacao?.advogado_id || ''); }, [arrematacao?.advogado_id]);
  useEffect(() => {
    if (role !== 'admin' || !arrematacao?.id) { setMonitorExito(null); return; }
    let cancel = false;
    apiCall(`/api/honorarios-split?arrematacao_id=${arrematacao.id}`).then(r => r.json()).then(d => {
      if (!cancel && d && Array.isArray(d.linhas)) setMonitorExito(d);
    }).catch(e => console.error('[caso] monitor do êxito:', e?.message || e));
    return () => { cancel = true; };
  }, [role, arrematacao?.id, recarregaMonitor]);
  // ADVOGADO/ESCRITÓRIO DO ÊXITO (07/10, pedido do dono): vincular quem conduziu o jurídico, mesmo que
  // tenha se cadastrado DEPOIS do arremate — o rateio é recalculado na hora (projeção abaixo).
  const salvarAdvogadoExito = async () => {
    if (!arrematacao?.id) return;
    setSalvandoAdvExito(true);
    try {
      const r = await apiCall(`/api/arrematacoes?id=${arrematacao.id}`, { method: 'PATCH', body: JSON.stringify({ advogado_id: advExito || null }) });
      const d = await r.json().catch(() => ({}));
      if (!r.ok) { alert(d.error || 'Não foi possível vincular.'); return; }
      setArrematacao(prev => prev ? { ...prev, advogado_id: advExito || null } : prev);
      setRecarregaMonitor(n => n + 1);
    } finally { setSalvandoAdvExito(false); }
  };


  // ─── Carregar caso ────────────────────────────────────────────────────────
  const carregarCaso = useCallback(async () => {
    if (!user) return;
    try {
      let casoData;
      if (casoId) {
        const { data, error } = await supabase.from('casos').select('*').eq('id', casoId).single();
        if (error) throw error;
        casoData = data;
      } else if (imovelInit) {
        // Verifica se já existe caso para este imovel_id do cliente (no modo suporte,
        // o cliente é o usuário VISUALIZADO — effectiveUserId —, nunca o da equipe).
        const clienteAlvo = effectiveUserId || user.id;
        // 18/10 (bug bounty): erro de leitura virava "não existe" e criava um caso DUPLICADO do mesmo imóvel.
        const { data: existentes, error: erroExistente } = await supabase.from('casos')
          .select('*')
          .eq('cliente_id', clienteAlvo)
          .eq('imovel_id', imovelInit.id)
          .order('created_at', { ascending: true }).limit(1);
        if (erroExistente) throw erroExistente;
        const existente = existentes?.[0] || null;
        if (existente) {
          casoData = existente;
          nav(`/caso/${existente.id}`, { replace: true });
        } else {
          // Cria novo caso — SÓ o próprio cliente cria o seu (abrir a página logado
          // como equipe criava um caso-fantasma em nome do ADMIN, que passou a aparecer
          // em "Meus acompanhamentos" dele; achado do dono 30/07 — Rua Marte/Barueri).
          const ehEquipe = ['admin', 'analista', 'advogado', 'suporte', 'consultor'].includes(role);
          if (ehEquipe && !impersonate) {
            // Antes de barrar: talvez JÁ exista caso deste imóvel, de outro cliente — é o que
            // a equipe quase sempre quer ver. O guard de 30/07 estava certo em não CRIAR, mas
            // mandava a equipe para uma tela vermelha com um "Voltar" e mais nada (relato do
            // dono, 11/08: "eu buscando um imóvel deu esse erro"). Barrar sem oferecer o
            // caminho certo é meio guard: protege o dado e trava a pessoa.
            // `created_at`, NÃO `criado_em` (corrigido 11/08, na varredura de fim de dia).
            // A tabela `casos` usa o padrão em inglês; as vizinhas do projeto usam os dois
            // conforme a época em que nasceram. Aqui o erro era especialmente ruim: esta é a
            // consulta de RESGATE que eu escrevi hoje para o "eu buscando um imóvel deu esse
            // erro" — ela existe justamente para oferecer um caminho em vez de tela vermelha.
            // Com a coluna errada, ela dava 400, o `throw errBusca` abaixo subia, e a pessoa
            // via a tela vermelha do mesmo jeito. O conserto tinha um defeito da mesma
            // família que ele veio consertar.
            const { data: deOutro, error: errBusca } = await supabase.from('casos')
              .select('id, cliente_id')
              .eq('imovel_id', imovelInit.id)
              .order('created_at', { ascending: false })
              .limit(1);
            // `error` checado: uma falha de leitura aqui NÃO é "não existe caso" — sem isso
            // a equipe veria "nenhum caso" em cima de um 500 e concluiria a coisa errada.
            if (errBusca) throw errBusca;
            if (deOutro?.length) { nav(`/caso/${deOutro[0].id}`, { replace: true }); return; }
            setErro({
              msg: 'Este imóvel ainda não tem acompanhamento aberto.',
              detalhe: 'Como equipe você não abre um caso em seu próprio nome — o caso pertence ao cliente. '
                + 'Entre em modo suporte pelo Cliente 360 para agir por ele, ou veja os casos já existentes na Central da Equipe.',
              acoes: [
                { label: 'Central da Equipe', onClick: () => nav('/admin?aba=Equipe&sub=casos') },
                { label: 'Cliente 360 (entrar em modo suporte)', onClick: () => nav('/cliente-360') },
                { label: 'Voltar', onClick: () => nav(-1), secundario: true },
              ],
            });
            setLoading(false);
            return;
          }
          const { data: novo, error: errNovo } = await supabase.from('casos').insert({
            cliente_id: clienteAlvo,
            imovel_id: imovelInit.id || null,
            imovel_endereco: [imovelInit.endereco, imovelInit.cidade, imovelInit.estado].filter(Boolean).join(', '),
            imovel_valor: imovelInit.valorMinimo || imovelInit.valorAvaliacao || null,
            status_etapa: 'analise_solicitada',
            tipo_leilao: imovelInit.modalidade === 'judicial' ? 'judicial' : /^venda_(direta|online)$/.test(imovelInit.modalidade || '') ? 'venda_direta' : 'extrajudicial',
          }).select().single();
          if (errNovo) throw errNovo;
          casoData = novo;
          nav(`/caso/${novo.id}`, { replace: true });
        }
      } else {
        setErro('Imóvel não especificado.');
        setLoading(false);
        return;
      }

      setCaso(casoData);

      // Carrega dados paralelos
      const [jobsR, relR, reunR, jurR, arrR, procR, cotaR, configHon, imovelR] = await Promise.all([
        supabase.from('analise_jobs').select('*').eq('caso_id', casoData.id),
        supabase.from('analise_relatorios').select('*').eq('caso_id', casoData.id),
        supabase.from('reunioes').select('*').eq('caso_id', casoData.id).order('numero'),
        supabase.from('analise_juridica').select('*').eq('caso_id', casoData.id).maybeSingle(),
        supabase.from('arrematacoes').select('*').eq('caso_id', casoData.id).maybeSingle(),
        supabase.from('procuracoes').select('*').eq('caso_id', casoData.id).order('versao', {ascending:false}).limit(1).maybeSingle(),
        // 19/08: no modo suporte a cota lida/gravada é a do CLIENTE visualizado, nunca a da
        // equipe — `user.id` aqui fazia o staff ler (e adiante queimar) a própria cota.
        supabase.from('cotas_analise').select('*').eq('usuario_id', effectiveUserId || user.id).eq('mes_ref', mesRef()).maybeSingle(),
        supabase.from('config_honorarios').select('*').eq('id', 1).maybeSingle(),
        casoData.imovel_id
          // Tabela e coluna CERTAS (08/08): não existe `imoveis` nem `link_leilao` — é
          // `imoveis_leilao` e `url_lote`. A consulta devolvia 400 e a tela do caso perdia a
          // data do leilão e o link do lote em silêncio.
          ? supabase.from('imoveis_leilao_mascarado').select('data_leilao,titulo,url_lote').eq('id', casoData.imovel_id).maybeSingle()
          : Promise.resolve({ data: null }),
      ]);

      // 19/08: nenhuma das nove leituras checava `error` — falha de leitura virava lista
      // vazia e REABILITAVA botões já usados (gerar procuração de novo, refazer arrematação).
      // Falha de leitura é erro na tela, nunca estado "não existe".
      for (const r of [jobsR, relR, reunR, jurR, arrR, procR, cotaR]) {
        if (r?.error) throw r.error;
      }
      setJobs(jobsR.data || []);
      setRelatorios(relR.data || []);
      setReunioes(reunR.data || []);
      setJuridica(jurR.data || null);
      setArrematacao(arrR.data || null);
      setProcuracao(procR.data || null);
      if (configHon.data) setHonorariosConfig(configHon.data);
      if (imovelR.data) setImovelExtra(imovelR.data);

      // Cota: se não existe, usa defaults do plano
      const planoRole = role || 'explorador';
      const limites = COTAS_PLANO[planoRole] || COTAS_PLANO.explorador;
      if (cotaR.data) {
        setCota(cotaR.data);
      } else {
        setCota({ analises_usadas:0, analises_limite: limites.mercado, reunioes_usadas:0, reunioes_limite: limites.reunioes, extras_analista:0 });
      }

      // Carrega ou cria chamado vinculado ao caso
      let chamado = null;
      // 18/10 (bug bounty): `maybeSingle()` sem filtro de segmento quebrava assim que o jurídico criava o
      // chamado `interno` do mesmo caso (2 linhas → erro → data nula) e a tela criava OUTRO chamado a cada
      // carregamento — há casos com 6. Pega o mais antigo não-interno, e erro de leitura não cria nada.
      const { data: chamados, error: erroChamado } = await supabase.from('chamados')
        .select('id').eq('caso_id', casoData.id).or('segmento.is.null,segmento.neq.interno')
        .order('criado_em', { ascending: true }).limit(1);
      const chamadoExist = chamados?.[0] || null;
      if (erroChamado) {
        console.error('[Caso] ler chamado do caso:', erroChamado.message);
      } else if (chamadoExist) {
        chamado = chamadoExist;
      } else {
        const { data: novoChamado } = await supabase.from('chamados').insert({
          user_id: casoData.cliente_id,
          caso_id: casoData.id,
          titulo: `Análise: ${casoData.imovel_endereco || 'Imóvel'}`,
          // `descricao` NÃO existe em `chamados` (08/08) — o insert devolvia 400 e o canal de
          // atendimento do caso nunca era criado. O contexto já vive no título e no caso_id.
          //
          // 18/08: nascia 'em_atendimento' e por isso ENTRAVA na fila — este canal é criado ao
          // ABRIR a página do caso, sem ninguém pedir nada. Era o "1 EM AT." do painel: um
          // chamado de 08/08 com ZERO mensagens e nenhum atendente. Mesma regra da saudação da
          // IA: canal que o sistema abriu não é chamado até alguém falar. O gatilho
          // `promove_saudacao` o transforma em 'aberto' quando o cliente escrever.
          status: 'saudacao',
        }).select('id').single();
        chamado = novoChamado;
      }

      if (chamado) {
        // Nomes REAIS das colunas (08/08): `criado_em` (não created_at), `autor_id` (não
        // user_id) e `conteudo` (não mensagem). Com os nomes errados o order dava 400 e, quando
        // passava, o texto vinha undefined — o histórico do atendimento aparecia vazio.
        const { data: msgsData } = await supabase.from('chamados_mensagens')
          .select('*')
          .eq('chamado_id', chamado.id)
          .order('criado_em');
        setMsgs((msgsData || []).map(m => ({ ...m, remetente_id: m.autor_id, texto: m.conteudo })));
        setChamadoId(chamado.id);
      }

    } catch (e) {
      setErro(e.message);
    } finally {
      setLoading(false);
    }
  }, [casoId, user, role, imovelInit, nav, impersonate, effectiveUserId]);

  useEffect(() => { carregarCaso(); }, [carregarCaso]);

  // Certidões recomendadas do laudo documental (raio-X jurídico) → checklist.
  const slugCert = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '').slice(0, 60);
  useEffect(() => {
    // 21/12: caso AVULSO não tem cliente_id — `.eq('user_id', null)` virava o texto "null" e o PostgREST respondia 400
    // (erros_cliente 19/12). Sem cliente não há laudo dele; a lista começa vazia.
    if (!caso?.imovel_id || !caso?.cliente_id) { setCertidoes([]); return; }
    let cancel = false;
    (async () => {
      // 19/08: sem o filtro de usuário, staff (que enxerga várias linhas por RLS) podia
      // receber o checklist de certidões do laudo de OUTRO cliente. O laudo que vale é o do
      // cliente DESTE caso.
      const { data, error } = await supabase.from('analises_documental').select('result').eq('imovel_id', caso.imovel_id).eq('user_id', caso.cliente_id).limit(8);
      if (cancel) return;
      if (error) { console.warn('[caso] certidões do laudo não lidas:', error.message); return; }
      let lista = [];
      for (const r of (data || [])) {
        const c = r?.result?.raioX?.certidoesRecomendadas;
        if (Array.isArray(c) && c.length) { lista = c; break; }
      }
      setCertidoes(lista.filter(x => x && x.nome));
      setCertStatus(caso.certidoes_status && typeof caso.certidoes_status === 'object' ? caso.certidoes_status : {});
    })();
    return () => { cancel = true; };
  }, [caso?.imovel_id, caso?.cliente_id, caso?.certidoes_status]);

  const toggleCert = async (nome) => {
    const k = slugCert(nome);
    const anterior = certStatus;
    const novo = { ...certStatus, [k]: !certStatus[k] };
    setCertStatus(novo);
    // 19/08: o update era descartado — RLS/falha deixava a tela marcada e o banco não.
    const { error } = await supabase.from('casos').update({ certidoes_status: novo }).eq('id', caso.id);
    if (error) { setCertStatus(anterior); setMsg('Não foi possível salvar o checklist. Tente de novo.'); }
  };

  // Scroll chat
  useEffect(() => {
    if (chatRef.current) chatRef.current.scrollTop = chatRef.current.scrollHeight;
  }, [msgs]);

  // Polling de jobs em processamento
  useEffect(() => {
    if (!caso) return;
    const temAtivos = jobs.some(j => ['aguardando','processando'].includes(j.status));
    if (!temAtivos) return;
    const t = setInterval(() => carregarCaso(), 30000);
    return () => clearInterval(t);
  }, [caso, jobs, carregarCaso]);

  // ─── Solicitar análise ───────────────────────────────────────────────────
  const solicitarAnalise = async (tipo) => {
    if (!caso || !user) return;
    setSolicitando(p => ({ ...p, [tipo]:true }));
    setMsg('');
    try {
      // Verifica cota (staff tem cota ilimitada)
      if (isCliente) {
        const limites = COTAS_PLANO[role] || COTAS_PLANO.explorador;
        const usadas = cota?.analises_usadas || 0;
        const limite = (cota?.analises_limite || limites.mercado) + (cota?.extras_analista || 0);
        if (usadas >= limite) {
          setMsg('Você atingiu o limite de análises do seu plano neste mês.');
          return;
        }
      }

      // Cria job. 19/08: `ignoreDuplicates` é ON CONFLICT DO NOTHING — sem `.select()`, o 2º
      // clique no mesmo tipo devolvia `error: null` com ZERO linhas, nenhum job novo, e a
      // cota era queimada mesmo assim. `.select()` prova o que foi criado.
      const prazoLimite = new Date(Date.now() + 48*60*60*1000).toISOString();
      const { data: jobCriado, error } = await supabase.from('analise_jobs').upsert({
        caso_id: caso.id,
        tipo,
        status: 'aguardando',
        tentativas: 0,
        max_tentativas: 3,
        prazo_limite_em: prazoLimite,
        input_json: {
          imovel_endereco: caso.imovel_endereco,
          imovel_valor: caso.imovel_valor,
          tipo_leilao: caso.tipo_leilao,
        },
      }, { onConflict: 'caso_id,tipo', ignoreDuplicates: true }).select();
      if (error) throw error;
      if (!jobCriado?.length) {
        setMsg('Esta análise já foi solicitada para este caso — nada foi cobrado.');
        return;
      }

      // Incrementa cota se cliente — SÓ quando o job foi de fato criado, e sempre na cota do
      // CLIENTE do caso (no modo suporte, `user.id` é o staff — era a cota errada).
      if (isCliente) {
        const mes = mesRef();
        const cotaUserId = effectiveUserId || user.id;
        const { error: errCota } = await supabase.from('cotas_analise').upsert({
          usuario_id: cotaUserId,
          mes_ref: mes,
          analises_usadas: (cota?.analises_usadas || 0) + 1,
          analises_limite: cota?.analises_limite || COTAS_PLANO[role]?.mercado || 3,
          reunioes_usadas: cota?.reunioes_usadas || 0,
          reunioes_limite: cota?.reunioes_limite || COTAS_PLANO[role]?.reunioes || 0,
        }, { onConflict: 'usuario_id,mes_ref' });
        if (errCota) console.error('[caso] cota não incrementada:', errCota.message);
        else setCota(p => ({ ...p, analises_usadas: (p?.analises_usadas||0)+1 }));
      }

      setMsg('Análise solicitada! Você receberá notificação quando o relatório estiver pronto.');
      await carregarCaso();
    } catch (e) {
      setMsg(`Erro: ${e.message}`);
    } finally {
      setSolicitando(p => ({ ...p, [tipo]:false }));
    }
  };

  // ─── Enviar para jurídico ────────────────────────────────────────────────
  const encaminharJuridico = async () => {
    if (!caso) return;
    setSolicitando(p => ({ ...p, juridico:true }));
    try {
      const prazo = new Date(Date.now() + 10*24*60*60*1000).toISOString();
      const { error } = await supabase.from('analise_juridica').insert({
        caso_id: caso.id,
        prazo_ate: prazo,
        // pré-preenche o que a IA já tem nos relatórios
      });
      if (error && !error.message.includes('duplicate')) throw error;
      // Admin escolhe pra qual dos jurídicos vai (17/09, pedido do dono — hoje são 2).
      // Analista/demais equipe seguem no sorteio automático de sempre. Se o admin
      // escolheu um diferente do já gravado no caso, a escolha VALE (regrava).
      let advogadoId = caso.advogado_id;
      if (role === 'admin' && advogadoEscolhido && advogadoEscolhido !== advogadoId) {
        // `.select()` prova que a linha foi gravada — sem isto, um RLS/filtro que não
        // alcance o caso devolveria error:null e a escolha do admin sumiria em silêncio
        // (o servidor releria caso.advogado_id ANTIGO, ou sorteado, sem avisar ninguém).
        const { data: upd, error: eUpd } = await supabase.from('casos')
          .update({ advogado_id: advogadoEscolhido }).eq('id', caso.id).select('advogado_id');
        if (eUpd || !upd?.length) throw new Error(eUpd?.message || 'Não foi possível gravar o jurídico escolhido no caso.');
        advogadoId = advogadoEscolhido;
      } else if (!advogadoId) {
        const { data: advs } = await supabase.from('perfis').select('id').eq('role','advogado').eq('ativo', true);
        if (advs?.length) {
          const sorteado = advs[Math.floor(Math.random() * advs.length)].id;
          const { data: upd, error: eUpd } = await supabase.from('casos')
            .update({ advogado_id: sorteado }).eq('id', caso.id).select('advogado_id');
          if (eUpd || !upd?.length) throw new Error(eUpd?.message || 'Não foi possível gravar o jurídico sorteado no caso.');
          advogadoId = sorteado;
        }
      }
      // Um clique: envia ao advogado por e-mail (anexos + avaliação documental),
      // marca o caso como solicitado e abre o acompanhamento no Atendimento interno.
      const r = await apiCall('/api/enviar-juridico-email', { method:'POST', body: JSON.stringify({ caso_id: caso.id }) });
      const d = await r.json();
      if (!r.ok) throw new Error(d.error || 'Falha ao enviar e-mail ao advogado');
      await carregarCaso();
      setMsg(`📨 Documentação enviada ao advogado (${d.advogado}) com ${d.anexos} anexo(s). A devolutiva chega por e-mail e aparece no Atendimento. Prazo de 10 dias.${d.aviso ? ` ⚠️ ${d.aviso}` : ''}`);
    } catch (e) {
      setMsg(`Erro: ${e.message}`);
    } finally {
      setSolicitando(p => ({ ...p, juridico:false }));
    }
  };

  // ─── Concluir reunião com parecer (analista) ──────────────────────────────
  const marcarReuniaoRealizada = async (reuniao, parecer) => {
    if (!caso || !reuniao) return;
    setMarcandoReu(true);
    setMsg('');
    try {
      const r = await apiCall('/api/marcar-reuniao', { method:'POST', body: JSON.stringify({ caso_id: caso.id, reuniao_id: reuniao.id, parecer, observacoes: obsReu }) });
      const d = await r.json();
      if (!r.ok) throw new Error(d.error || 'Falha ao concluir a reunião');
      setObsReu('');
      await carregarCaso();
      setMsg(parecer === 'aprovado'
        ? '✅ Reunião concluída, aprovada para arrematação. Encaminhamento ao jurídico liberado.'
        : '⛔ Reunião concluída, reprovada para arrematação. O fluxo não segue para o jurídico.');
    } catch (e) {
      setMsg(`Erro: ${e.message}`);
    } finally {
      setMarcandoReu(false);
    }
  };

  // ─── Registrar arrematação ────────────────────────────────────────────────
  const salvarArrematacao = async () => {
    if (!caso) return;
    setSalvandoArr(true);
    try {
      const valor = parseFloat(String(arrForm.valor_arrematado).replace(/\./g,'').replace(',','.')) || 0;
      if (!valor) { setMsg('Informe o valor de arrematação.'); return; }

      // HONORÁRIO MÍNIMO (termo de adesão, decisão do dono 30/07): o texto já promete
      // R$ 7.000,00 sempre que 10% ficar abaixo disso — o cálculo tinha que aplicar o piso.
      // 21/12: tabela por faixa (10% → 6%) com o mínimo — a mesma conta que o banco aplica
      const honorariosValor = honorarioExito(valor, { ...honorariosConfig, honorario_minimo: Number(honorariosConfig.honorario_minimo) || 7000 }).honorario;

      // 19/08: `user.id` aqui era o defeito de identidade do modo suporte — o staff
      // registrando pelo cliente gravava a arrematação EM NOME DO ADMIN (e o rateio de
      // honorários usa `arrematante_id`). O dono da arrematação é o cliente do CASO.
      const { data: arr, error } = await supabase.from('arrematacoes').upsert({
        caso_id: caso.id,
        cliente_id: caso.cliente_id,
        arrematante_id: caso.cliente_id,    // compat com api/arrematacoes.js (honorários)
        imovel_id: caso.imovel_id || null,  // pode ser nulo em arremate manual (fora da base)
        status: 'registrado',
        tipo_leilao: arrForm.tipo_leilao,
        valor_arrematado: valor,
        honorarios_valor: honorariosValor,
        honorarios_status: 'pendente',
        em_nome_proprio: arrForm.em_nome_proprio,
        ...(arrForm.em_nome_proprio ? {} : {
          beneficiario_nome: arrForm.beneficiario_nome,
          beneficiario_cpf: arrForm.beneficiario_cpf,
          beneficiario_qualif: arrForm.beneficiario_qualif,
          beneficiario_endereco: arrForm.beneficiario_endereco,
        }),
        documento_tipo: arrForm.tipo_leilao === 'judicial' ? 'auto_arrematacao' : 'boleto',
      }, { onConflict: 'caso_id' }).select().single();
      if (error) throw error;

      const { error: errEtapaArr } = await supabase.from('casos').update({ status_etapa:'arrematado' }).eq('id', caso.id);
      if (errEtapaArr) throw errEtapaArr;
      setArrematacao(arr);

      // DOCUMENTO DA ARREMATAÇÃO (02/10, dono): o campo só guardava o NOME do arquivo — nada subia.
      // Agora vai pelo mesmo porteiro dos documentos do imóvel (api/upload-anexo: foto, PDF, Word,
      // texto) como auto de arrematação (judicial) ou boleto da aquisição, e o caminho fica gravado
      // na arrematação. Falha no envio NÃO desfaz o registro: a mensagem diz o que faltou.
      let avisoDoc = '';
      if (arrFile) {
        if (!caso.imovel_id) avisoDoc = ' O documento NÃO foi anexado: esta arrematação não tem imóvel vinculado — anexe-o na tela do imóvel.';
        else {
          try {
            const { data: { session } } = await supabase.auth.getSession();
            const fd = new FormData();
            fd.append('file', arrFile);
            fd.append('imovel_id', caso.imovel_id);
            fd.append('tipo', arrForm.tipo_leilao === 'judicial' ? 'auto_arrematacao' : 'boleto_aquisicao');
            const r = await fetch('/api/upload-anexo', { method: 'POST', headers: { Authorization: `Bearer ${session?.access_token || ''}` }, body: fd });
            const j = await r.json().catch(() => ({}));
            if (!r.ok) throw new Error(j.error || `HTTP ${r.status}`);
            const { data: upd, error: errDoc } = await supabase.from('arrematacoes').update({ documento_url: j.storage_path }).eq('id', arr.id).select('id');
            if (errDoc || !upd?.length) throw new Error(errDoc?.message || 'documento enviado, mas não ficou vinculado à arrematação');
            setArrFile(null);
            avisoDoc = ' Documento anexado.';
          } catch (eDoc) {
            avisoDoc = ` O documento NÃO foi anexado (${eDoc.message}) — tente de novo pela tela do imóvel.`;
          }
        }
      }
      setMsg(`Arrematação registrada! Honorários de ${fmt(honorariosValor)} serão cobrados (${Number(honorariosConfig.total_pct).toFixed(2)}%).${avisoDoc}`);
      await carregarCaso();
    } catch (e) {
      setMsg(`Erro: ${e.message}`);
    } finally {
      setSalvandoArr(false);
    }
  };

  // ─── Link de pagamento dos honorários — checkout Transparente próprio (não é mais um
  // link hospedado do MP: é só a URL do BidPro; o cliente escolhe PIX/cartão, ver
  // src/pages/PagarHonorario.jsx) ──────────
  const linkHonorario = arrematacao ? `${window.location.origin}/#/honorario/${arrematacao.id}` : '';
  const copiarLinkHonorario = async () => {
    try {
      await navigator.clipboard.writeText(linkHonorario);
      setLinkHonorarioCopiado(true);
      setTimeout(() => setLinkHonorarioCopiado(false), 2500);
    } catch { /* padrao-ok: clipboard indisponível (http/permissão) — o link já está visível e selecionável na tela */ }
  };

  // ─── Gerar procuração ─────────────────────────────────────────────────────
  const gerarProcuracao = async () => {
    if (!caso || !arrematacao) return;
    setGerandoProc(true);
    try {
      // Busca dados do cliente e advogado (CPF vem cheio e decifrado do backend,
      // pois entra no documento legal — autorizado para o jurídico/titular).
      const advId = caso.advogado_id;
      const { data: perfilCliente } = await supabase.from('perfis').select('nome,endereco').eq('id', caso.cliente_id).single();
      const perfilAdv = advId ? (await supabase.from('perfis').select('nome,endereco').eq('id', advId).single()).data : null;
      let cpfs = {};
      try {
        const idsCpf = [caso.cliente_id, advId].filter(Boolean);
        const rc = await apiCall('/api/cpf-revelar', { method: 'POST', body: JSON.stringify({ ids: idsCpf, full: true }) });
        cpfs = (await rc.json())?.cpfs || {};
      } catch { /* segue sem CPF se o backend falhar */ }

      const dadosOutorgante = {
        nome: perfilCliente?.nome || '',
        cpf: cpfs[caso.cliente_id] || '',
        endereco: perfilCliente?.endereco || '',
      };
      const dadosOutorgado = perfilAdv ? {
        nome: perfilAdv.nome || '',
        cpf: (advId && cpfs[advId]) || '',
        endereco: perfilAdv.endereco || '',
      } : {};
      const dadosImovel = {
        endereco: caso.imovel_endereco,
        valor: arrematacao.valor_arrematado,
        tipo_leilao: caso.tipo_leilao,
        ...(arrematacao.em_nome_proprio ? {} : {
          beneficiario_nome: arrematacao.beneficiario_nome,
          beneficiario_cpf: arrematacao.beneficiario_cpf,
        }),
      };

      // Gera conteúdo via Edge Function (ou stub)
      const conteudo = `# PROCURAÇÃO\n\n**OUTORGANTE:** ${dadosOutorgante.nome} (CPF: ${dadosOutorgante.cpf})\n**Endereço:** ${dadosOutorgante.endereco}\n\n**OUTORGADO:** ${dadosOutorgado.nome || '(advogado a ser designado)'} (CPF: ${dadosOutorgado.cpf || ''})\n\n**OBJETO:** Representação no processo de arrematação do imóvel situado em ${dadosImovel.endereco}, pelo valor de ${fmt(dadosImovel.valor)}, ${caso.tipo_leilao === 'judicial' ? 'em leilão judicial' : 'em leilão extrajudicial'}.\n\n${!arrematacao.em_nome_proprio ? `\n**BENEFICIÁRIO:** ${arrematacao.beneficiario_nome} (CPF: ${arrematacao.beneficiario_cpf})\n` : ''}\n\nPoderes: representar o OUTORGANTE perante o leiloeiro, assinar documentos, receber o imóvel e praticar todos os atos necessários à conclusão da arrematação.\n\n_Gerado em ${new Date().toLocaleDateString('pt-BR')}_`;

      const { data: proc, error } = await supabase.from('procuracoes').insert({
        caso_id: caso.id,
        arrematacao_id: arrematacao.id,
        // 19/08: era `user.id` — no modo suporte a procuração nascia em nome do ADMIN
        // enquanto o `dados_outorgante` era do cliente. O dono do documento é o cliente.
        cliente_id: caso.cliente_id,
        advogado_id: advId || null,
        dados_outorgante: dadosOutorgante,
        dados_outorgado: dadosOutorgado,
        dados_imovel: dadosImovel,
        conteudo_md: conteudo,
        versao: 1,
        assinado: false,
        advogado_notificado: false,
        admin_notificado: false,
      }).select().single();
      if (error) throw error;

      setProcuracao(proc);
      setMsg('Procuração gerada! Leia e assine para notificar o advogado.');
      toggleSec('proc');
    } catch (e) {
      setMsg(`Erro: ${e.message}`);
    } finally {
      setGerandoProc(false);
    }
  };

  // ─── Assinar procuração ───────────────────────────────────────────────────
  const assinarProcuracao = async () => {
    if (!procuracao) return;
    try {
      // 19/08: sem `.select()`, a RLS (só o CLIENTE assina — staff em modo suporte não) casava
      // ZERO linhas com `error: null` e a tela dizia "Procuração assinada!" sobre um documento
      // com efeito jurídico que ninguém assinou. Só `.select()` prova o que mudou (forma #3).
      const { data: assinadas, error: errAss } = await supabase.from('procuracoes').update({
        assinado: true,
        assinado_em: new Date().toISOString(),
        ip_assinatura: 'cliente',
        advogado_notificado: true,
        admin_notificado: true,
      }).eq('id', procuracao.id).select('id');
      if (errAss) throw errAss;
      if (!assinadas?.length) {
        setMsg('A assinatura é pessoal do cliente: peça para ele assinar pela conta dele. Nada foi alterado.');
        return;
      }

      const { error: errEtapa } = await supabase.from('casos').update({ status_etapa:'procuracao_assinada' }).eq('id', caso.id);
      if (errEtapa) throw errEtapa;
      await carregarCaso();
      setMsg('Procuração assinada! Advogado e administrador foram notificados.');
    } catch (e) {
      setMsg(`Erro: ${e.message}`);
    }
  };

  // ─── Enviar mensagem no chat ──────────────────────────────────────────────
  const enviarMsg = async () => {
    if (!chatInput.trim() || !caso || !chamadoId) return;
    setEnviando(true);
    try {
      // COLUNAS REAIS (08/08): a tabela é `autor_id`/`autor_nome`/`autor_tipo`/`conteudo`/
      // `criado_em`. O insert antigo mandava `user_id`/`mensagem` (inexistentes) → 400, e como
      // o supabase-js NÃO dá throw, o erro era engolido: `nova` vinha undefined e a tela
      // mostrava "Cannot read properties of undefined". Nenhuma mensagem do caso era gravada.
      // `autor_tipo` segue a convenção do ChatSuporte — é o que o health check usa para saber
      // se quem falou foi o CLIENTE.
      const { data: nova, error: msgErr } = await supabase.from('chamados_mensagens').insert({
        chamado_id: chamadoId,
        autor_id: user.id,
        autor_nome: nome || 'Usuário',
        // 21/08: era `role === 'cliente'` — condição MORTA (nenhum papel se chama 'cliente':
        // são explorador/top2/.../analista/advogado/admin), então 100% das mensagens gravavam
        // 'atendente', até a do próprio cliente. Isso escondia a fala do cliente da fila de
        // Atendimento (incoming exige 'cliente') e envenenava o SLA (`tempo_processo`/health-check
        // contava a fala do cliente como "resposta humana"). Decide pelo papel REAL de quem digita
        // (`roleReal`, não o efetivo): cliente de verdade → 'cliente'; staff, mesmo em suporte,
        // → 'atendente'. É o que o SLA precisa.
        autor_tipo: ['analista', 'advogado', 'admin', 'consultor'].includes(roleReal) ? 'atendente' : 'cliente',
        conteudo: chatInput.trim(),
        anexos: [],
        remetente_role: role,
      }).select('*').single();
      if (msgErr) throw msgErr;
      setMsgs(p => [...p, { ...nova, remetente_id: nova.autor_id, texto: nova.conteudo }]);
      setChatInput('');
    } catch (e) {
      setMsg(`Erro ao enviar: ${e.message}`);
    } finally {
      setEnviando(false);
    }
  };

  // ─── Helpers ──────────────────────────────────────────────────────────────
  const getJob = (tipo) => jobs.find(j => j.tipo === tipo);
  const getRel = (tipo) => relatorios.filter(r => r.tipo === tipo).sort((a,b) => b.versao - a.versao)[0];
  const analisesConcluidas = TIPOS_ANALISE.every(t => getJob(t.tipo)?.status === 'concluido');
  const reuniao1 = reunioes.find(r => r.numero === 1);
  const reuniao2 = reunioes.find(r => r.numero === 2);

  const cotaInfo = cota ? {
    usadas: cota.analises_usadas || 0,
    limite: (cota.analises_limite || 3) + (cota.extras_analista || 0),
    reunioesUsadas: cota.reunioes_usadas || 0,
    reunioesLimite: cota.reunioes_limite || 0,
  } : { usadas:0, limite:3, reunioesUsadas:0, reunioesLimite:0 };

  const podeSolicitarAnalise = isStaff || cotaInfo.usadas < cotaInfo.limite;

  // ─── Google Agenda ────────────────────────────────────────────────────────
  const linkGoogleAgenda = () => {
    const titulo = imovelExtra?.titulo || caso?.imovel_endereco || 'Leilão de Imóvel';
    const dataLeilao = imovelExtra?.data_leilao;
    const linkLeilao = imovelExtra?.url_lote || '';
    const endereco   = caso?.imovel_endereco || '';

    // Formata data para o formato do Google Calendar: YYYYMMDD
    // Se não há horário definido, define como dia inteiro
    let dates = '';
    if (dataLeilao) {
      const d = dataLeilao.replace(/-/g, '');
      dates = `${d}/${d}`;
    }

    const detalhes = [
      `📋 Imóvel: ${endereco}`,
      linkLeilao ? `🔗 Link do leilão: ${linkLeilao}` : '',
      `📁 Caso BidPro: ${window.location.origin}/#/caso/${caso?.id}`,
    ].filter(Boolean).join('\n');

    const params = new URLSearchParams({
      action: 'TEMPLATE',
      text: `🏠 Leilão, ${titulo}`,
      ...(dates ? { dates } : {}),
      details: detalhes,
      ...(endereco ? { location: endereco } : {}),
    });

    return `https://calendar.google.com/calendar/render?${params.toString()}`;
  };

  if (loading) return (
    <div style={{ display:'flex', justifyContent:'center', alignItems:'center', minHeight:'60vh' }}>
      <Loader2 size={32} color="#0D63DB" style={{animation:'spin 1s linear infinite'}}/>
    </div>
  );

  // `erro` aceita string (falha crua) OU { msg, detalhe, acoes } — porque um bloqueio de
  // FLUXO não é uma falha: quem chega aqui precisa do próximo passo, não de um "Voltar".
  if (erro) {
    const e = typeof erro === 'string' ? { msg: erro } : erro;
    const acoes = e.acoes?.length ? e.acoes : [{ label: 'Voltar', onClick: () => nav(-1), secundario: true }];
    return (
      <div style={{ maxWidth:600, margin:'60px auto', padding:24, textAlign:'center' }}>
        <AlertTriangle size={40} color="#ef4444" style={{marginBottom:12}}/>
        <div style={{ color:'#ef4444', fontWeight:700, fontSize:16 }}>{e.msg}</div>
        {e.detalhe && (
          <div style={{ color:'#64748b', fontSize:14, lineHeight:1.6, marginTop:10 }}>{e.detalhe}</div>
        )}
        <div style={{ display:'flex', gap:10, justifyContent:'center', flexWrap:'wrap', marginTop:18 }}>
          {acoes.map((a) => (
            <button key={a.label} onClick={a.onClick} style={btn(a.secundario ? '#64748b' : '#0D63DB')}>{a.label}</button>
          ))}
        </div>
      </div>
    );
  }

  if (!caso) return null;

  const statusAtual = caso.status_etapa;
  const podeDescartar = ['admin', 'analista', 'consultor'].includes(role);
  // DESCARTAR / REABRIR (17/12, dono): declínio da operação. A etapa `descartado` tira o caso de todos os
  // crons e listas que filtram por etapa; a trigger guarda a etapa anterior (etapa_antes_descarte) e o Reabrir
  // volta para ela. `.select()` prova a gravação — RLS que não alcança a linha devolve error null.
  const descartarCaso = async () => {
    const motivo = window.prompt('Descartar esta operação? Ela sai do pipeline e das projeções.\n\nMotivo (opcional):', '');
    if (motivo === null) return;
    const { data, error } = await supabase.from('casos')
      .update({ status_etapa: 'descartado', descartado_motivo: motivo.trim() || null }).eq('id', caso.id).select('*');
    if (error || !data?.length) { alert('Não foi possível descartar: ' + (error?.message || 'sem permissão para este caso')); return; }
    setCaso(data[0]);
  };
  const reabrirCaso = async () => {
    if (!window.confirm('Reabrir esta operação? Ela volta para a etapa em que estava.')) return;
    const { data, error } = await supabase.from('casos')
      .update({ status_etapa: caso.etapa_antes_descarte || 'analise_solicitada' }).eq('id', caso.id).select('*');
    if (error || !data?.length) { alert('Não foi possível reabrir: ' + (error?.message || 'sem permissão para este caso')); return; }
    setCaso(data[0]);
  };
  const temPosArremate = !!arrematacao || statusAtual === 'arrematado';
  const assessoriaConcluida = !!(caso.posse_em && caso.registro_em);

  return (
    <div style={{ maxWidth:860, margin:'0 auto', padding: isMobile ? '16px 12px' : '28px 20px', overflowWrap:'break-word' }}>

      {/* Pós-arremate: botão FIXO + popup (auto na 1ª vez). Guia + Financiamento
          só existem depois de sinalizar o arremate, o lançamento real é aqui. */}
      {temPosArremate && (
        <button onClick={() => setGuiaAberta(true)}
          style={{ position:'fixed', right:20, bottom:20, zIndex:1500, padding:'12px 18px', background:'#059669', color:'white', border:'none', borderRadius:30, fontWeight:800, fontSize:13, cursor:'pointer', boxShadow:'0 8px 24px rgba(5,150,105,0.4)', display:'flex', alignItems:'center', gap:8 }}>
          <ClipboardList size={16}/> Guia pós-arremate
        </button>
      )}
      {temPosArremate && guiaAberta && (
        <div onClick={e => { if (e.target === e.currentTarget) setGuiaAberta(false); }}
          style={{ position:'fixed', inset:0, background:'rgba(0,0,0,0.5)', zIndex:2000, display:'flex', alignItems:'center', justifyContent:'center', padding:16 }}>
          <div style={{ background:'#f8fafc', borderRadius:16, width:'100%', maxWidth:760, maxHeight:'92vh', overflowY:'auto', padding:20, boxShadow:'0 20px 60px rgba(0,0,0,0.3)' }}>
            <div style={{ display:'flex', justifyContent:'space-between', alignItems:'center', marginBottom:14 }}>
              <div style={{ fontSize:17, fontWeight:900, color:'#065f46', display:'flex', alignItems:'center', gap:8 }}><ClipboardList size={19}/> Acompanhamento pós-arrematação</div>
              <button onClick={() => setGuiaAberta(false)} style={{ background:'none', border:'none', fontSize:22, cursor:'pointer', color:'#94a3b8' }}>✕</button>
            </div>
            <div style={{ display:'flex', flexDirection:'column', gap:16 }}>
              <div style={card}>
                <GuiaPosArrematacao modalidade={caso.tipo_leilao || 'extrajudicial'} imovelId={caso.imovel_id || caso.id} onNavCNJ={()=>{}} onNavCertidoes={()=>{}} />
              </div>
              <div style={card}>
                <FinanciamentoTracker imovelId={caso.imovel_id || caso.id} imovelNome={caso.imovel_endereco || 'Imóvel arrematado'} onSalvo={()=>{}} />
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Cabeçalho */}
      <div style={{ ...card, marginBottom:20 }}>
        <div style={{ display:'flex', alignItems:'flex-start', gap:14, flexWrap:'wrap' }}>
          <div style={{ flex:1, minWidth:200 }}>
            <div style={{ fontSize:12, color:'#94a3b8', fontWeight:600, marginBottom:4 }}>Análise de Imóvel</div>
            <div style={{ fontSize:18, fontWeight:900, color:'#111111', lineHeight:1.3 }}>
              {caso.imovel_endereco || 'Imóvel sem endereço'}
            </div>
            {caso.imovel_valor && (
              <div style={{ fontSize:13, color:'#64748b', marginTop:4 }}>
                Valor de referência: <strong>{fmt(caso.imovel_valor)}</strong>
              </div>
            )}
            <div style={{ marginTop:10 }}>
              <Badge label={STATUS_ETAPA_LABEL[statusAtual] || statusAtual} color="#0D63DB" bg="#eff6ff"/>
              <span style={{ marginLeft:8, fontSize:11, color:'#64748b' }}>{caso.tipo_leilao === 'judicial' ? 'Leilão Judicial' : caso.tipo_leilao === 'venda_direta' ? 'Venda Direta' : 'Leilão Extrajudicial'}</span>
            </div>
          </div>
          {podeDescartar && !caso.arrematado_em && statusAtual !== 'concluido' && (
            statusAtual === 'descartado' ? (
              <button onClick={reabrirCaso}
                style={{ padding:'7px 12px', background:'white', color:'#0D63DB', border:'1px solid #bfdbfe', borderRadius:8, fontWeight:700, fontSize:12, cursor:'pointer' }}>
                Reabrir operação
              </button>
            ) : (
              <button onClick={descartarCaso}
                style={{ padding:'7px 12px', background:'white', color:'#b91c1c', border:'1px solid #fecaca', borderRadius:8, fontWeight:700, fontSize:12, cursor:'pointer' }}>
                Descartar operação
              </button>
            )
          )}
          {imovelInit?.url && (
            <a href={imovelInit.url} target="_blank" rel="noreferrer" style={{ display:'flex', alignItems:'center', gap:6, fontSize:12, color:'#0D63DB', fontWeight:700, textDecoration:'none' }}>
              Ver no leiloeiro <ExternalLink size={12}/>
            </a>
          )}
        </div>
        {statusAtual === 'descartado' && (
          <div style={{ marginTop:12, background:'#fef2f2', border:'1px solid #fecaca', borderRadius:10, padding:'10px 12px', fontSize:12.5, color:'#991b1b' }}>
            Operação descartada{caso.descartado_em ? ` em ${new Date(caso.descartado_em).toLocaleDateString('pt-BR')}` : ''}
            {caso.descartado_motivo ? ` — ${caso.descartado_motivo}` : ''}. Não entra no pipeline nem nas projeções.
          </div>
        )}
        <div style={{ marginTop:14 }}>
          <EtapaTimeline status={statusAtual}/>
        </div>
      </div>

      {/* Encerramento da assessoria (15/12, dono): conclui com a POSSE e o REGISTRO, em qualquer ordem. Fica na
          página, não no guia pós-arremate: a equipe precisa alcançar o campo do registro em qualquer etapa. */}
      {(temPosArremate || caso.arrematado_em) && (
        <div style={{ ...card, marginBottom:20 }}>
          <div style={{ fontSize:14, fontWeight:800, color: assessoriaConcluida ? '#065f46' : '#111', marginBottom:4, display:'flex', alignItems:'center', gap:8 }}>
            {assessoriaConcluida && <CheckCircle2 size={18} color="#059669"/>}
            {assessoriaConcluida ? 'Assessoria concluída' : 'Conclusão da assessoria'}
          </div>
          <div style={{ fontSize:12, color:'#64748b', lineHeight:1.6, marginBottom:12 }}>
            {assessoriaConcluida ? 'Posse e registro do imóvel confirmados.' : 'A assessoria deste imóvel se conclui com a posse e o registro. Faltando um dos dois, ela segue em andamento.'}
          </div>
          <div style={{ display:'grid', gridTemplateColumns: isMobile ? 'minmax(0,1fr)' : 'minmax(0,1fr) minmax(0,1fr)', gap:12 }}>
            <div style={{ border:'1px solid #e2e8f0', borderRadius:10, padding:12 }}>
              <div style={{ fontSize:12.5, fontWeight:800, color:'#334155', marginBottom:8 }}>Posse do imóvel</div>
              {caso.posse_em
                ? <div style={{ fontSize:13, color:'#065f46', fontWeight:700 }}>Confirmada em {dataBrasilia(caso.posse_em)}</div>
                : (
                  <button onClick={marcarPosse} disabled={posseLoad}
                    style={{ padding:'10px 14px', background: posseLoad ? '#94a3b8' : '#059669', color:'white', border:'none', borderRadius:10, fontWeight:800, fontSize:13, cursor: posseLoad ? 'default':'pointer', display:'inline-flex', alignItems:'center', gap:8 }}>
                    {posseLoad ? <><Loader2 size={15} style={{ animation:'spin 1s linear infinite' }}/> Salvando…</> : <><CheckCircle2 size={15}/> {isStaff ? 'Confirmar posse' : 'Tomei posse do imóvel'}</>}
                  </button>
                )}
            </div>
            <div style={{ border:'1px solid #e2e8f0', borderRadius:10, padding:12 }}>
              <div style={{ fontSize:12.5, fontWeight:800, color:'#334155', marginBottom:8 }}>Registro na matrícula</div>
              {caso.registro_em && <div style={{ fontSize:13, color:'#065f46', fontWeight:700 }}>Registrado em {dataBrasilia(caso.registro_em)}</div>}
              {!caso.registro_em && !isAnalista && <div style={{ fontSize:13, color:'#64748b' }}>Ainda não informado. A equipe atualiza quando o cartório concluir.</div>}
              {isAnalista && (
                <div style={{ display:'flex', gap:8, flexWrap:'wrap', marginTop: caso.registro_em ? 8 : 0 }}>
                  <input type="date" aria-label="Data do registro" max={hojeBrasilia()} value={registroData ?? (caso.registro_em ? String(caso.registro_em).slice(0, 10) : '')}
                    onChange={e => setRegistroData(e.target.value)}
                    style={{ padding:'8px 10px', border:'1px solid #cbd5e1', borderRadius:8, fontSize:13 }}/>
                  <button onClick={salvarRegistro} disabled={posseLoad || !registroData}
                    style={{ padding:'8px 14px', background: posseLoad || !registroData ? '#94a3b8' : '#0D63DB', color:'white', border:'none', borderRadius:8, fontWeight:800, fontSize:13, cursor: posseLoad || !registroData ? 'default':'pointer' }}>
                    {caso.registro_em ? 'Corrigir data' : 'Salvar registro'}
                  </button>
                </div>
              )}
            </div>
          </div>
        {/* Pós-posse: a assessoria (para esta arrematação) encerrou e a conta voltou ao
            Explorador. Pergunta se quer manter os benefícios e recomenda o Investidor Pro. */}
        {posseUpsell && (
          <div onClick={() => setPosseUpsell(false)}
            style={{ position:'fixed', inset:0, background:'rgba(15,23,42,0.6)', display:'flex', alignItems:'center', justifyContent:'center', zIndex:1000, padding:16 }}>
            <div onClick={e => e.stopPropagation()}
              style={{ background:'white', borderRadius:18, width:'100%', maxWidth:440, overflow:'hidden', boxShadow:'0 20px 60px rgba(0,0,0,0.3)' }}>
              <div style={{ background:'linear-gradient(135deg,#0D63DB,#084BA6)', padding:'22px 24px', color:'white' }}>
                <div style={{ fontSize:20, fontWeight:900, lineHeight:1.2 }}>Assessoria concluída! 🎉</div>
                <div style={{ fontSize:13, opacity:0.92, marginTop:6, lineHeight:1.55 }}>
                  O trabalho da assessoria para este imóvel foi concluído com a posse e o registro. Sua conta voltou para o plano <strong>Explorador</strong>. Quer continuar com os benefícios de investidor?
                </div>
              </div>
              <div style={{ padding:'20px 24px' }}>
                <div style={{ fontSize:12, fontWeight:800, color:'#64748b', textTransform:'uppercase', letterSpacing:0.5, marginBottom:10 }}>Com o Investidor Pro você mantém</div>
                <div style={{ display:'flex', flexDirection:'column', gap:10 }}>
                  {[
                    ['📑','Relatórios completos','Mercadológico, Documental + Jurídico e o Laudo (Parecer Final) de cada imóvel que analisar.'],
                    ['📈','Índice BidPro','A referência de preço por região para avaliar as próximas oportunidades.'],
                  ].map(([ic,t,ds],i) => (
                    <div key={i} style={{ display:'flex', gap:10, alignItems:'flex-start' }}>
                      <span style={{ fontSize:18, flexShrink:0 }}>{ic}</span>
                      <div>
                        <div style={{ fontSize:13.5, fontWeight:800, color:'#111' }}>{t}</div>
                        <div style={{ fontSize:12, color:'#64748b', lineHeight:1.5 }}>{ds}</div>
                      </div>
                    </div>
                  ))}
                </div>
                <button onClick={() => { setPosseUpsell(false); nav('/planos'); }}
                  style={{ width:'100%', marginTop:18, padding:'13px', background:'#0D63DB', color:'white', border:'none', borderRadius:12, fontWeight:800, fontSize:15, cursor:'pointer' }}>
                  Assinar o Investidor Pro →
                </button>
                <button onClick={() => setPosseUpsell(false)}
                  style={{ width:'100%', marginTop:8, padding:'10px', background:'none', color:'#94a3b8', border:'none', fontSize:13, fontWeight:600, cursor:'pointer' }}>
                  Agora não, seguir no Explorador
                </button>
              </div>
            </div>
          </div>
        )}
        </div>
      )}

      {/* Enviar e-mail do caso — ad-hoc, com todos os anexos do lote (+ docs pessoais se
          assessorado). Diferente de "Encaminhar ao Jurídico" abaixo: não muda o status do caso,
          só manda o que já temos pra quem escolher (jurídico ou o leiloeiro deste lote).
          Componente compartilhado com ImovelDetalhe.jsx — ver EnviarEmailCasoLote.jsx. */}
      {isStaff && <EnviarEmailCasoLote casoId={caso.id} cardStyle={{ ...card, marginBottom:20 }} />}

      {/* Documentos do caso (15/10, dono): anexos dos e-mails lidos pela IA e separados em pessoais e
          da arrematação — ver DocumentosCaso.jsx / caso-documentos-cron. */}
      {isStaff && <ParcelasCaso casoId={caso.id} cardStyle={{ ...card, marginBottom:20 }} />}
      {/* Destinatários e frequência do andamento ao jurídico (17/10) — só admin. 12/11: em qualquer etapa (a cópia ao
          cliente vale também para lote aprovado para arrematação); os pedidos automáticos seguem só depois do arremate. */}
      {role === 'admin' && (
        <AcompanhamentoJuridicoCaso caso={caso} onSalvo={(c) => setCaso((x) => ({ ...x, ...c }))} cardStyle={{ ...card, marginBottom:20 }} />
      )}
      {isStaff && <EmailsDoCaso casoId={caso.id} cardStyle={{ ...card, marginBottom:20 }} />}
      {isStaff && <DocumentosCaso casoId={caso.id} podeMover={['admin', 'analista', 'consultor'].includes(role)} cardStyle={{ ...card, marginBottom:20 }} />}

      {/* Andamento do processo (prazo processual pós-arremate) — SÓ ADMIN, pedido do dono 24/09.
          Diário de etapas + consulta sob demanda ao CNJ (DataJud/DJEN). Ver AndamentoProcessoCaso.jsx. */}
      {/* 24/09: equipe edita; o assessorado dono do caso acompanha em modo leitura (etapas visíveis ao cliente) */}
      <AndamentoProcessoCaso casoId={caso.id} imovelId={caso.imovel_id} podeEditar={['admin', 'analista', 'consultor', 'advogado'].includes(role)} cardStyle={{ ...card, marginBottom:20 }} />

      {/* Certidões e diligências (checklist interativo do raio-X jurídico) */}
      {certidoes.length > 0 && (
        <div style={{ ...card, marginBottom:20 }}>
          <div style={{ fontSize:15, fontWeight:900, color:'#111', display:'flex', alignItems:'center', gap:8, marginBottom:4 }}>📋 Certidões e diligências</div>
          <div style={{ fontSize:12, color:'#64748b', marginBottom:12 }}>
            Marque conforme obtiver cada documento. <strong>{certidoes.filter(c => certStatus[slugCert(c.nome)]).length}/{certidoes.length}</strong> concluídas.
          </div>
          <div style={{ display:'flex', flexDirection:'column', gap:8 }}>
            {certidoes.map((c, i) => {
              const feito = !!certStatus[slugCert(c.nome)];
              return (
                <button key={i} onClick={() => toggleCert(c.nome)}
                  style={{ display:'flex', gap:10, alignItems:'flex-start', textAlign:'left', background: feito?'#f0fdf4':'#f8fafc', border:`1px solid ${feito?'#bbf7d0':'#e2e8f0'}`, borderRadius:10, padding:'10px 12px', cursor:'pointer' }}>
                  <span style={{ flexShrink:0, width:18, height:18, borderRadius:5, border:`2px solid ${feito?'#16a34a':'#cbd5e1'}`, background: feito?'#16a34a':'white', color:'white', fontSize:12, fontWeight:900, display:'flex', alignItems:'center', justifyContent:'center', marginTop:1 }}>{feito?'✓':''}</span>
                  <div style={{ minWidth:0 }}>
                    <div style={{ fontSize:13, fontWeight:700, color:'#111', textDecoration: feito?'line-through':'none' }}>
                      {c.nome} {c.online ? <span style={{ fontSize:10, color:'#15803d', fontWeight:800 }}>· online</span> : null}
                    </div>
                    <div style={{ fontSize:11.5, color:'#64748b', lineHeight:1.5 }}>{[c.orgao, c.motivo].filter(Boolean).join(' · ')}</div>
                  </div>
                </button>
              );
            })}
          </div>
        </div>
      )}

      {/* Cota */}
      {isCliente && (
        <div style={{ ...card, marginBottom:20, background:'#f8fafc', padding:'12px 16px', display:'flex', gap:20, flexWrap:'wrap', alignItems:'center' }}>
          <div>
            <span style={{ fontSize:11, color:'#64748b', fontWeight:600 }}>ANÁLISES NO MÊS</span>
            <div style={{ fontSize:18, fontWeight:900, color: cotaInfo.usadas >= cotaInfo.limite ? '#ef4444' : '#111111' }}>
              {cotaInfo.usadas} / {cotaInfo.limite}
            </div>
          </div>
          <div>
            <span style={{ fontSize:11, color:'#64748b', fontWeight:600 }}>REUNIÕES NO MÊS</span>
            <div style={{ fontSize:18, fontWeight:900, color:'#111111' }}>
              {cotaInfo.reunioesUsadas} / {cotaInfo.reunioesLimite}
            </div>
          </div>
          {cotaInfo.usadas >= cotaInfo.limite && (
            <div style={{ fontSize:12, color:'#92400e', background:'#fef3c7', padding:'8px 12px', borderRadius:8 }}>
              Cota esgotada para este mês.
              <button onClick={() => nav('/planos')} style={{ marginLeft:8, color:'#0D63DB', background:'none', border:'none', fontWeight:700, cursor:'pointer', fontSize:12 }}>Fazer upgrade</button>
            </div>
          )}
        </div>
      )}

      {msg && (
        <div style={{ padding:'12px 16px', background: msg.startsWith('Erro') ? '#fef2f2' : '#f0fdf4', border:'1px solid', borderColor: msg.startsWith('Erro') ? '#fecaca' : '#bbf7d0', borderRadius:10, marginBottom:16, fontSize:13, color: msg.startsWith('Erro') ? '#991b1b' : '#166534' }}>
          {msg}
          <button onClick={()=>setMsg('')} style={{ float:'right', background:'none', border:'none', cursor:'pointer', color:'#94a3b8' }}>×</button>
        </div>
      )}

      {/* Seção 1: Análises */}
      <div style={{ marginBottom:12 }}>
        <Secao
          title="Análises e Relatórios"
          icon={BarChart3}
          color="#0D63DB"
          open={secOpen.analises}
          onToggle={() => toggleSec('analises')}
          badge={`${jobs.filter(j=>j.status==='concluido').length} de ${TIPOS_ANALISE.length} concluídas`}
        >
          <div style={{ display:'flex', flexDirection:'column', gap:10, paddingTop:14 }}>
            {(isAnalista || isAdvogado) && (
              <AnaliseAutomatica
                casoId={caso.id}
                imovelId={caso.imovel_id}
                relatorioInicial={getRel('juridica_preliminar')}
                onConcluido={carregarCaso}
                arrematado={!!caso.arrematado_em || caso.status_etapa === 'arrematado'}
                linkLeilao={imovelExtra?.url_lote || imovelInit?.url || null}
              />
            )}
            {TIPOS_ANALISE.map(info => (
              <AnaliseCard
                key={info.tipo}
                info={info}
                job={getJob(info.tipo)}
                relatorio={getRel(info.tipo)}
                podeSolicitar={podeSolicitarAnalise}
                solicitando={!!solicitando[info.tipo]}
                onSolicitar={() => solicitarAnalise(info.tipo)}
              />
            ))}
          </div>

          {analisesConcluidas && !reuniao1 && (isAnalista || (COTAS_PLANO[role]?.reunioes || 0) > 0) && (
            <div style={{ marginTop:16, padding:'14px 16px', background:'#eff6ff', borderRadius:10, border:'1px solid #bfdbfe' }}>
              {showAgendar === 1 ? (
                <AgendarReuniao
                  casoId={caso.id}
                  analistaId={caso.analista_id}
                  reuniaoNum={1}
                  titulo="Agendar 1ª Reunião com Analista"
                  onAgendado={() => { setShowAgendar(null); carregarCaso(); }}
                  onCancelar={() => setShowAgendar(null)}
                />
              ) : (
                <>
                  <div style={{ fontWeight:700, fontSize:14, color:'#084BA6', marginBottom:8 }}>
                    {isAnalista ? 'Relatórios prontos, agendar reunião com cliente' : 'Relatórios prontos, agende sua reunião com o analista'}
                  </div>
                  <button onClick={() => setShowAgendar(1)} style={{ ...btn('#0D63DB'), fontSize:12 }}>
                    <Calendar size={13} style={{marginRight:6,verticalAlign:'middle'}}/>Escolher horário
                  </button>
                </>
              )}
            </div>
          )}
        </Secao>
      </div>

      {/* Seção 2: Reunião 1 */}
      <div style={{ marginBottom:12 }}>
        <Secao
          title="Reunião com Analista"
          icon={Video}
          color="#7c3aed"
          open={secOpen.reuniao}
          onToggle={() => toggleSec('reuniao')}
          badge={reuniao1 ? (reuniao1.status === 'realizada' ? (reuniao1.parecer_arrematacao === 'aprovado' ? 'Realizada · Aprovada' : reuniao1.parecer_arrematacao === 'reprovado' ? 'Realizada · Reprovada' : 'Realizada') : `Agendada: ${fmtDate(reuniao1.data_hora)}`) : caso.status_etapa === 'arrematado' ? 'Não se aplica (arremate atribuído)' : 'Aguardando relatórios'}
          disabled={!analisesConcluidas && !reuniao1 && caso.status_etapa !== 'arrematado'}
        >
          {reuniao1 ? (
            <div style={{ paddingTop:14 }}>
              <div style={{ display:'grid', gridTemplateColumns:'minmax(0, 1fr) minmax(0, 1fr)', gap:10 }}>
                <div><span style={lbl}>Data e Hora</span><div style={{ fontSize:14, fontWeight:700 }}>{fmtDate(reuniao1.data_hora)}</div></div>
                <div><span style={lbl}>Status</span><Badge label={reuniao1.status} color={reuniao1.status==='realizada'?'#10b981':'#7c3aed'} bg={reuniao1.status==='realizada'?'#ecfdf5':'#f5f3ff'}/></div>
              </div>
              {reuniao1.link_videochamada && (
                <a href={reuniao1.link_videochamada} target="_blank" rel="noreferrer" style={{ display:'inline-flex', alignItems:'center', gap:6, marginTop:12, padding:'8px 14px', background:'#7c3aed', color:'white', borderRadius:8, fontWeight:700, fontSize:12, textDecoration:'none' }}>
                  <Video size={13}/> Acessar videochamada
                </a>
              )}
              {reuniao1.observacoes && (
                <div style={{ marginTop:12, fontSize:12, color:'#475569' }}><strong>Observações:</strong> {reuniao1.observacoes}</div>
              )}

              {/* Parecer do analista (quando já registrado) */}
              {reuniao1.parecer_arrematacao && (
                <div style={{ marginTop:12 }}>
                  <span style={lbl}>Parecer para arrematação</span>
                  <Badge
                    label={reuniao1.parecer_arrematacao === 'aprovado' ? '✓ Aprovado para arrematação' : '✕ Reprovado para arrematação'}
                    color={reuniao1.parecer_arrematacao === 'aprovado' ? '#10b981' : '#ef4444'}
                    bg={reuniao1.parecer_arrematacao === 'aprovado' ? '#ecfdf5' : '#fef2f2'}
                  />
                </div>
              )}

              {/* Analista conclui a reunião e emite o parecer (marca como realizada) */}
              {isAnalista && reuniao1.status !== 'cancelada' && !reuniao1.parecer_arrematacao && (
                <div style={{ marginTop:16, padding:'14px', background:'#f5f3ff', borderRadius:10, border:'1px solid #ddd6fe' }}>
                  <div style={{ fontWeight:700, fontSize:13, color:'#5b21b6', marginBottom:4 }}>Concluir reunião e emitir parecer</div>
                  <div style={{ fontSize:11, color:'#6d28d9', marginBottom:10 }}>Registre o resultado da reunião. <strong>Aprovado</strong> libera o encaminhamento ao jurídico; <strong>reprovado</strong> encerra o fluxo de arrematação.</div>
                  <textarea
                    value={obsReu}
                    onChange={e => setObsReu(e.target.value)}
                    placeholder="Observações da reunião (opcional)"
                    rows={2}
                    style={{ ...inp, marginBottom:10, resize:'vertical' }}
                  />
                  <div style={{ display:'flex', gap:10, flexWrap:'wrap' }}>
                    <button onClick={() => marcarReuniaoRealizada(reuniao1, 'aprovado')} disabled={marcandoReu} style={{ ...btn('#10b981'), fontSize:12, opacity: marcandoReu?0.6:1 }}>
                      {marcandoReu
                        ? <Loader2 size={13} style={{marginRight:6,verticalAlign:'middle',animation:'spin 1s linear infinite'}}/>
                        : <Check size={13} style={{marginRight:6,verticalAlign:'middle'}}/>}
                      Aprovar para arrematação
                    </button>
                    <button onClick={() => marcarReuniaoRealizada(reuniao1, 'reprovado')} disabled={marcandoReu} style={{ ...btn('#ef4444'), fontSize:12, opacity: marcandoReu?0.6:1 }}>
                      <AlertTriangle size={13} style={{marginRight:6,verticalAlign:'middle'}}/>Reprovar
                    </button>
                  </div>
                </div>
              )}

              {/* Reprovado, estado terminal */}
              {reuniao1.parecer_arrematacao === 'reprovado' && (
                <div style={{ marginTop:16, padding:'12px 14px', background:'#fef2f2', borderRadius:10, border:'1px solid #fecaca', fontSize:12, color:'#991b1b' }}>
                  O analista <strong>não recomendou</strong> este imóvel para arrematação. O fluxo não segue para a análise jurídica.
                </div>
              )}

              {/* Encaminhar para jurídico (somente após aprovação do analista) */}
              {isAnalista && reuniao1.parecer_arrematacao === 'aprovado' && !juridica && podeSolicitarJuridico && (
                <div style={{ marginTop:16, padding:'14px', background:'#fefce8', borderRadius:10, border:'1px solid #fde68a' }}>
                  <div style={{ fontWeight:700, fontSize:13, color:'#92400e', marginBottom:4 }}>Encaminhar para análise jurídica</div>
                  <div style={{ fontSize:11, color:'#a16207', marginBottom:8 }}>Um clique envia ao advogado, por e-mail, todos os anexos + a avaliação documental. A devolutiva dele volta automaticamente para o Atendimento.</div>
                  {role === 'admin' && advogadosAtivos.length > 0 && (
                    <div style={{ marginBottom:8 }}>
                      <label style={{ display:'block', fontSize:10.5, color:'#92400e', fontWeight:700, marginBottom:3 }}>Enviar para qual jurídico?</label>
                      <select value={advogadoEscolhido} onChange={e => setAdvogadoEscolhido(e.target.value)}
                        style={{ width:'100%', padding:'6px 8px', borderRadius:6, border:'1px solid #fde68a', fontSize:12, background:'white' }}>
                        <option value="">Sortear automaticamente</option>
                        {advogadosAtivos.map(a => <option key={a.id} value={a.id}>{a.nome}</option>)}
                      </select>
                    </div>
                  )}
                  <button onClick={encaminharJuridico} disabled={!!solicitando.juridico} style={{ ...btn('#d97706'), fontSize:12, opacity: solicitando.juridico?0.6:1 }}>
                    {solicitando.juridico
                      ? <><Loader2 size={13} style={{marginRight:6,verticalAlign:'middle',animation:'spin 1s linear infinite'}}/>Enviando…</>
                      : <><ClipboardList size={13} style={{marginRight:6,verticalAlign:'middle'}}/>Encaminhar ao Jurídico</>}
                  </button>
                </div>
              )}
              {isCliente && reuniao1.parecer_arrematacao === 'aprovado' && !podeSolicitarJuridico && !juridica && (
                <div style={{ marginTop:12, padding:'12px', background:'#fef2f2', borderRadius:8, fontSize:12, color:'#991b1b' }}>
                  A análise jurídica está disponível apenas nos planos Assessorado e Leilão Club.
                  <button onClick={() => nav('/planos')} style={{ marginLeft:8, color:'#0D63DB', background:'none', border:'none', fontWeight:700, cursor:'pointer', fontSize:12 }}>Fazer upgrade</button>
                </div>
              )}
            </div>
          ) : caso.status_etapa === 'arrematado' ? (
            // Caso ATRIBUÍDO manualmente pela equipe (atribuir-arremate.js): já é uma
            // arrematação real, nunca passa pela reunião — "aprovar para arrematação"
            // não faz sentido aqui, o arremate já aconteceu de verdade. Sem este ramo, o
            // botão "Encaminhar ao Jurídico" nunca aparecia para este tipo de caso (18/09,
            // achado ao investigar o caso do Marcos).
            <div style={{ paddingTop:14 }}>
              <div style={{ fontSize:12, color:'#64748b', marginBottom:12 }}>
                Este caso foi atribuído diretamente pela equipe (arremate já realizado) — não passa por reunião de aprovação.
              </div>
              {isAnalista && !juridica && podeSolicitarJuridico && (
                <div style={{ padding:'14px', background:'#fefce8', borderRadius:10, border:'1px solid #fde68a' }}>
                  <div style={{ fontWeight:700, fontSize:13, color:'#92400e', marginBottom:4 }}>Encaminhar para análise jurídica</div>
                  <div style={{ fontSize:11, color:'#a16207', marginBottom:8 }}>Um clique envia ao advogado, por e-mail, todos os anexos + a avaliação documental. A devolutiva dele volta automaticamente para o Atendimento.</div>
                  {role === 'admin' && advogadosAtivos.length > 0 && (
                    <div style={{ marginBottom:8 }}>
                      <label style={{ display:'block', fontSize:10.5, color:'#92400e', fontWeight:700, marginBottom:3 }}>Enviar para qual jurídico?</label>
                      <select value={advogadoEscolhido} onChange={e => setAdvogadoEscolhido(e.target.value)}
                        style={{ width:'100%', padding:'6px 8px', borderRadius:6, border:'1px solid #fde68a', fontSize:12, background:'white' }}>
                        <option value="">Sortear automaticamente</option>
                        {advogadosAtivos.map(a => <option key={a.id} value={a.id}>{a.nome}</option>)}
                      </select>
                    </div>
                  )}
                  <button onClick={encaminharJuridico} disabled={!!solicitando.juridico} style={{ ...btn('#d97706'), fontSize:12, opacity: solicitando.juridico?0.6:1 }}>
                    {solicitando.juridico
                      ? <><Loader2 size={13} style={{marginRight:6,verticalAlign:'middle',animation:'spin 1s linear infinite'}}/>Enviando…</>
                      : <><ClipboardList size={13} style={{marginRight:6,verticalAlign:'middle'}}/>Encaminhar ao Jurídico</>}
                  </button>
                </div>
              )}
            </div>
          ) : (
            <div style={{ paddingTop:14, color:'#64748b', fontSize:13 }}>
              {analisesConcluidas
                ? 'Clique em "Escolher horário" acima para agendar sua reunião com o analista.'
                : 'A reunião será liberada após a conclusão dos relatórios de análise.'}
            </div>
          )}
        </Secao>
      </div>

      {/* Seção 3: Análise Jurídica */}
      <div style={{ marginBottom:12 }}>
        <Secao
          title="Análise Jurídica"
          icon={ShieldAlert}
          color="#d97706"
          open={secOpen.juridico}
          onToggle={() => toggleSec('juridico')}
          badge={juridica ? (juridica.entregue_em ? 'Parecer emitido' : `Prazo: ${fmtDate(juridica.prazo_ate)}`) : 'Aguardando encaminhamento'}
          disabled={!juridica && !isAnalista}
        >
          {juridica ? (
            <div style={{ paddingTop:14 }}>
              {/* Visualização para cliente, só após entrega */}
              {isCliente && !juridica.entregue_em && (
                <div style={{ color:'#64748b', fontSize:13 }}>
                  O advogado está analisando. Prazo: <strong>{fmtDate(juridica.prazo_ate)}</strong>
                </div>
              )}
              {(!isCliente || juridica.entregue_em) && juridica.nivel_risco && (
                <div>
                  <div style={{ display:'flex', gap:12, flexWrap:'wrap', marginBottom:14 }}>
                    <div style={{ padding:'10px 16px', borderRadius:10, background: RISCO_COLOR[juridica.nivel_risco]+'18', border:`1px solid ${RISCO_COLOR[juridica.nivel_risco]}40` }}>
                      <div style={{ fontSize:10, fontWeight:700, color:'#64748b', marginBottom:2 }}>NÍVEL DE RISCO</div>
                      <div style={{ fontSize:16, fontWeight:900, color: RISCO_COLOR[juridica.nivel_risco], textTransform:'uppercase' }}>{juridica.nivel_risco}</div>
                    </div>
                    {juridica.resultado && (
                      <div style={{ padding:'10px 16px', borderRadius:10, background: PARECER_COLOR[juridica.resultado]+'18', border:`1px solid ${PARECER_COLOR[juridica.resultado]}40` }}>
                        <div style={{ fontSize:10, fontWeight:700, color:'#64748b', marginBottom:2 }}>PARECER</div>
                        <div style={{ fontSize:16, fontWeight:900, color: PARECER_COLOR[juridica.resultado] }}>{PARECER_LABEL[juridica.resultado]}</div>
                      </div>
                    )}
                  </div>
                  {juridica.ressalvas && (
                    <div style={{ padding:'12px', background:'#fef3c7', borderRadius:8, fontSize:12, color:'#92400e', marginBottom:12 }}>
                      <strong>Ressalvas:</strong> {juridica.ressalvas}
                    </div>
                  )}
                  {juridica.relatorio_md && (
                    <div style={{ padding:'14px', background:'#f8fafc', borderRadius:10, border:'1px solid #e2e8f0', fontSize:12, color:'#475569', lineHeight:1.7, whiteSpace:'pre-wrap', maxHeight:300, overflow:'auto' }}>
                      {juridica.relatorio_md}
                    </div>
                  )}
                </div>
              )}

              {/* Cliente, ações após parecer jurídico entregue */}
              {isCliente && juridica.entregue_em && (
                <div style={{ marginTop:16, padding:'14px 16px', background:'#eff6ff', borderRadius:10, border:'1px solid #bfdbfe' }}>
                  <div style={{ fontWeight:700, fontSize:13, color:'#084BA6', marginBottom:4 }}>Próximos passos</div>
                  <div style={{ fontSize:12, color:'#1e40af', marginBottom:12, lineHeight:1.6 }}>
                    Seu analista entrará em contato para orientá-lo sobre a habilitação no leiloeiro e a estratégia de lance.
                    Enquanto isso, adicione o leilão à sua agenda para não perder a data.
                  </div>
                  <a
                    href={linkGoogleAgenda()}
                    target="_blank"
                    rel="noreferrer"
                    style={{ display:'inline-flex', alignItems:'center', gap:8, padding:'9px 16px', background:'#4285F4', color:'white', borderRadius:8, fontWeight:700, fontSize:12, textDecoration:'none' }}
                  >
                    <svg width="14" height="14" viewBox="0 0 48 48" style={{flexShrink:0}}>
                      <path fill="#fff" d="M24 22v4h7c-.3 1.6-1.3 3-2.7 3.9l4.3 3.3c2.5-2.3 4-5.7 4-9.7 0-.9-.1-1.8-.2-2.6H24z"/>
                      <path fill="#fff" d="M13.5 28.9l-1 .8-3.5 2.7C11.3 35.6 15.4 38 20 38c3.3 0 6.1-1.1 8.1-3l-4.3-3.3c-1.1.7-2.4 1.1-3.8 1.1-3 0-5.5-2-6.5-4.9z"/>
                      <path fill="#fff" d="M9 17.3c-.7 1.4-1 3-1 4.7s.3 3.3 1 4.7l4.5-3.5c-.2-.7-.4-1.4-.4-2.2s.1-1.5.4-2.2L9 17.3z"/>
                      <path fill="#fff" d="M20 14c1.7 0 3.3.6 4.5 1.8l3.4-3.4C25.9 10.5 23.1 9 20 9c-4.6 0-8.7 2.4-11 6.1l4.5 3.5c1-2.9 3.5-4.6 6.5-4.6z"/>
                    </svg>
                    Adicionar ao Google Agenda
                  </a>
                </div>
              )}

              {/* Advogado, formulário de checklist */}
              {isAdvogado && !juridica.entregue_em && (
                <ChecklistJuridico juridica={juridica} casoId={caso.id} onSalvo={carregarCaso}/>
              )}

              {/* 2ª reunião, analista ou cliente agenda após parecer */}
              {juridica.entregue_em && !reuniao2 && (isAnalista || (COTAS_PLANO[role]?.reunioes || 0) >= 2) && (
                <div style={{ marginTop:16, padding:'14px', background:'#ecfdf5', borderRadius:10, border:'1px solid #bbf7d0' }}>
                  {showAgendar === 2 ? (
                    <AgendarReuniao
                      casoId={caso.id}
                      analistaId={caso.analista_id}
                      reuniaoNum={2}
                      titulo="Agendar 2ª Reunião, Aprovação"
                      onAgendado={() => { setShowAgendar(null); carregarCaso(); }}
                      onCancelar={() => setShowAgendar(null)}
                    />
                  ) : (
                    <>
                      <div style={{ fontWeight:700, fontSize:13, color:'#166534', marginBottom:8 }}>
                        {isAnalista ? 'Agendar 2ª reunião com cliente para aprovação' : 'Agende a 2ª reunião para aprovação do parecer'}
                      </div>
                      <button onClick={() => setShowAgendar(2)} style={{ ...btn('#10b981'), fontSize:12 }}>
                        <Calendar size={13} style={{marginRight:6,verticalAlign:'middle'}}/>Escolher horário
                      </button>
                    </>
                  )}
                </div>
              )}
            </div>
          ) : (
            <div style={{ paddingTop:14, color:'#64748b', fontSize:13 }}>
              {isAnalista
                ? 'Realize a 1ª reunião e então encaminhe para análise jurídica.'
                : 'Aguardando encaminhamento pelo analista após a reunião inicial.'}
            </div>
          )}
        </Secao>
      </div>

      {/* Seção 4: 2ª Reunião */}
      {reuniao2 && (
        <div style={{ marginBottom:12 }}>
          <Secao
            title="2ª Reunião, Aprovação"
            icon={Video}
            color="#0891b2"
            open={secOpen.reuniao2 || false}
            onToggle={() => setSecOpen(p=>({...p, reuniao2:!p.reuniao2}))}
            badge={reuniao2.status === 'realizada' ? 'Realizada' : `Agendada: ${fmtDate(reuniao2.data_hora)}`}
          >
            <div style={{ paddingTop:14 }}>
              <div style={{ display:'grid', gridTemplateColumns:'minmax(0, 1fr) minmax(0, 1fr)', gap:10 }}>
                <div><span style={lbl}>Data e Hora</span><div style={{ fontSize:14, fontWeight:700 }}>{fmtDate(reuniao2.data_hora)}</div></div>
                <div><span style={lbl}>Status</span><Badge label={reuniao2.status} color="#0891b2" bg="#ecfeff"/></div>
              </div>
              {reuniao2.link_videochamada && (
                <a href={reuniao2.link_videochamada} target="_blank" rel="noreferrer" style={{ display:'inline-flex', alignItems:'center', gap:6, marginTop:12, padding:'8px 14px', background:'#0891b2', color:'white', borderRadius:8, fontWeight:700, fontSize:12, textDecoration:'none' }}>
                  <Video size={13}/> Acessar videochamada
                </a>
              )}
              {reuniao2.observacoes && (
                <div style={{ marginTop:10, fontSize:12, color:'#475569' }}><strong>Observações:</strong> {reuniao2.observacoes}</div>
              )}
              {/* Botão Google Agenda para o leilão, visível ao cliente */}
              {isCliente && (
                <div style={{ marginTop:14, paddingTop:12, borderTop:'1px solid #e2e8f0' }}>
                  <div style={{ fontSize:12, color:'#64748b', marginBottom:8 }}>Não esqueça de salvar o leilão na sua agenda:</div>
                  <a
                    href={linkGoogleAgenda()}
                    target="_blank"
                    rel="noreferrer"
                    style={{ display:'inline-flex', alignItems:'center', gap:8, padding:'8px 14px', background:'#4285F4', color:'white', borderRadius:8, fontWeight:700, fontSize:12, textDecoration:'none' }}
                  >
                    <Calendar size={13}/> Adicionar ao Google Agenda
                  </a>
                </div>
              )}
            </div>
          </Secao>
        </div>
      )}

      {/* Seção 5: Arrematação */}
      <div style={{ marginBottom:12 }}>
        <Secao
          title="Registrar Arrematação"
          icon={Gavel}
          color="#059669"
          open={secOpen.arr}
          onToggle={() => toggleSec('arr')}
          badge={arrematacao ? `${fmt(arrematacao.valor_arrematado)}, ${arrematacao.honorarios_status}` : 'Aguardando habilitação no leiloeiro'}
          disabled={!juridica?.entregue_em && !arrematacao}
        >
          {arrematacao ? (
            <div style={{ paddingTop:14 }}>
              <div style={{ display:'grid', gridTemplateColumns:'repeat(auto-fit, minmax(135px, 1fr))', gap:10, marginBottom:14 }}>
                <div><span style={lbl}>Valor Arrematado</span><div style={{ fontSize:18, fontWeight:900, color:'#059669' }}>{fmt(arrematacao.valor_arrematado)}</div></div>
                <div>
                  <span style={lbl}>Honorários ({Number(honorariosConfig.total_pct).toFixed(2)}%)</span>
                  <div style={{ fontSize:18, fontWeight:900, color:'#111111' }}>{fmt(arrematacao.honorarios_valor)}</div>
                </div>
              </div>
              <div style={{ display:'flex', gap:8, flexWrap:'wrap', marginBottom:10 }}>
                {(() => {
                  // Pago pelo cliente ≠ dinheiro na conta (17/10): cartão compensa ~D+30, cheque na data dele.
                  const parcial = arrematacao.honorarios_status === 'pago' && recebimentos?.liquidacao === 'parcial';
                  const pago = arrematacao.honorarios_status === 'pago' || arrematacao.honorarios_status === 'distribuido';
                  return <Badge label={parcial ? 'Pagamento parcial' : pago ? 'Honorários pagos' : 'Honorários pendentes'}
                    color={parcial ? '#b45309' : pago ? '#10b981' : '#f59e0b'}
                    bg={parcial ? '#fffbeb' : pago ? '#ecfdf5' : '#fef3c7'}/>;
                })()}
              </div>
              {isStaff && arrematacao.honorarios_status === 'pago' && recebimentos?.liquidacao === 'parcial' && (
                <div style={{ padding:'10px 12px', background:'#fffbeb', border:'1px solid #fde68a', borderRadius:8, fontSize:12, color:'#92400e', marginBottom:10, lineHeight:1.5 }}>
                  Compensado <strong>{fmt(recebimentos.compensado)}</strong> de {fmt(recebimentos.total)} · {recebimentos.recebimentos_a_compensar} recebimento(s) a compensar.
                  O saldo é repassado <strong>pelo sistema</strong> (crédito no saldo de cada um) conforme compensa — não repassar por fora.
                </div>
              )}
              {!arrematacao.em_nome_proprio && (
                <div style={{ padding:'10px 12px', background:'#f8fafc', borderRadius:8, fontSize:12, color:'#475569' }}>
                  <strong>Beneficiário:</strong> {arrematacao.beneficiario_nome} (CPF: {arrematacao.beneficiario_cpf})
                </div>
              )}

              {/* Link de pagamento dos honorários — página do próprio BidPro (checkout
                  Transparente, nossas cores); não é mais um link do MP. */}
              {isStaff && arrematacao.honorarios_status !== 'pago' && arrematacao.honorarios_status !== 'distribuido' && (
                <div style={{ marginTop:12, padding:'12px 14px', background:'#f8fafc', borderRadius:10, border:'1px solid #e2e8f0' }}>
                  <div style={{ fontSize:12.5, fontWeight:800, color:'#111', marginBottom:8, display:'flex', alignItems:'center', gap:6 }}>
                    <Link2 size={13}/> Link de pagamento dos honorários
                  </div>
                  <div style={{ fontSize:11, color:'#64748b', marginBottom:6 }}>
                    Envie ao arrematante — ele escolhe PIX ou cartão na página do BidPro:
                  </div>
                  <div style={{ display:'flex', gap:8, alignItems:'center', flexWrap:'wrap' }}>
                    <input readOnly value={linkHonorario} onFocus={e=>e.target.select()} style={{ ...inp, flex:'1 1 260px', fontSize:11, color:'#475569' }}/>
                    <button onClick={copiarLinkHonorario} style={{ ...btn(linkHonorarioCopiado ? '#059669' : '#0D63DB'), display:'flex', alignItems:'center', gap:6 }}>
                      {linkHonorarioCopiado ? <Check size={13}/> : <Copy size={13}/>}
                      {linkHonorarioCopiado ? 'Copiado' : 'Copiar'}
                    </button>
                    <a href={linkHonorario} target="_blank" rel="noreferrer" style={{ display:'inline-flex', alignItems:'center', gap:6, fontSize:11, color:'#0D63DB', fontWeight:700, textDecoration:'none' }}>
                      <ExternalLink size={12}/> Abrir
                    </a>
                  </div>
                </div>
              )}

              {/* Recebimentos em partes (17/09) — destrinchar o honorário quando o cliente
                  paga por métodos diferentes (Pix recebido fora do sistema, cheque, saldo no
                  cartão pelo link acima). Visível pra equipe do caso; só admin registra. */}
              {isStaff && arrematacao.honorarios_status !== 'distribuido' && (
                <div style={{ marginTop:12, padding:'12px 14px', background:'#f8fafc', borderRadius:10, border:'1px solid #e2e8f0' }}>
                  <div style={{ fontSize:12.5, fontWeight:800, color:'#111', marginBottom:8 }}>Recebimentos</div>
                  {carregandoReceb ? (
                    <div style={{ fontSize:12, color:'#64748b' }}><Loader2 size={12} style={{ animation:'spin 1s linear infinite', verticalAlign:'middle', marginRight:6 }}/>Carregando...</div>
                  ) : recebimentos ? (
                    <>
                      <div style={{ display:'flex', gap:16, flexWrap:'wrap', marginBottom:10, fontSize:12 }}>
                        <div><span style={{ color:'#64748b' }}>Recebido: </span><strong style={{ color:'#059669' }}>{fmt(recebimentos.recebido)}</strong></div>
                        <div><span style={{ color:'#64748b' }}>Saldo restante: </span><strong style={{ color: recebimentos.saldo_restante > 0 ? '#d97706' : '#059669' }}>{fmt(recebimentos.saldo_restante)}</strong></div>
                      </div>
                      {recebimentos.recebimentos?.length > 0 && (
                        <div style={{ display:'flex', flexDirection:'column', gap:6, marginBottom:10 }}>
                          {recebimentos.recebimentos.map(r => (
                            <div key={r.id} style={{ fontSize:11.5, padding:'8px 10px', background:'white', border:'1px solid #e2e8f0', borderRadius:8 }}>
                              <div style={{ display:'flex', justifyContent:'space-between', gap:8 }}>
                                <span style={{ fontWeight:700, color:'#111' }}>
                                  {{ pix_externo:'Pix (fora do sistema)', cheque:'Cheque', cartao_mp:'Cartão (link)', cartao_asaas:'Cartão (Asaas)', boleto_asaas:'Boleto (Asaas)', boleto_mp:'Boleto (link)', pix_mp:'Pix (link)', pix_asaas:'Pix (Asaas)', dinheiro:'Dinheiro', transferencia:'Transferência' }[r.metodo] || r.metodo}
                                </span>
                                <span style={{ fontWeight:800, color: r.status === 'estornado' ? '#dc2626' : '#059669' }}>
                                  {fmt(r.valor)}{r.status === 'aguardando_compensacao' ? ' (aguardando)' : r.status === 'estornado' ? ' (estornado)' : ''}
                                </span>
                              </div>
                              {r.metodo === 'cheque' && (r.banco || r.numero_cheque) && (
                                <div style={{ color:'#334155', marginTop:3, fontWeight:600 }}>
                                  {r.banco || '—'}{r.numero_cheque ? ` · cheque nº ${r.numero_cheque}` : ''}
                                </div>
                              )}
                              {r.metodo === 'cheque' && r.status !== 'estornado' && (
                                <div style={{ color: r.em_poder === 'advogado' ? '#7c3aed' : '#0f766e', marginTop:3, fontWeight:700 }}>
                                  {r.em_poder === 'advogado' ? 'Com o advogado (abate da cota dele)' : (r.compensado_em ? `Compensado em ${fmtDate(r.compensado_em)}` : 'Com a plataforma — a compensar')}
                                </div>
                              )}
                              {r.valor_liquido != null && Math.abs(Number(r.valor_liquido) - Number(r.valor)) >= 0.01 && (
                                <div style={{ color:'#334155', marginTop:3 }}>Líquido recebido: <b>{fmt(r.valor_liquido)}</b> (taxa {fmt(Number(r.valor) - Number(r.valor_liquido))})</div>
                              )}
                              <div style={{ color:'#64748b', marginTop:3 }}>{r.justificativa}</div>
                              <div style={{ color:'#94a3b8', marginTop:2, fontSize:10.5 }}>{fmtDate(r.criado_em)}</div>
                              {role === 'admin' && r.metodo === 'cheque' && r.status === 'confirmado' && (
                                <div style={{ display:'flex', gap:6, marginTop:6, flexWrap:'wrap' }}>
                                  {r.em_poder !== 'advogado' && !r.compensado_em && <button type="button" onClick={() => alterarCheque(r, 'cheque_compensou')} style={{ fontSize:11, padding:'4px 8px', borderRadius:6, border:'1px solid #99f6e4', background:'#f0fdfa', color:'#0f766e', cursor:'pointer' }}>Compensou</button>}
                                  <button type="button" onClick={() => alterarCheque(r, 'cheque_voltou')} style={{ fontSize:11, padding:'4px 8px', borderRadius:6, border:'1px solid #fecaca', background:'#fef2f2', color:'#b91c1c', cursor:'pointer' }}>Voltou (devolvido)</button>
                                  <button type="button" onClick={() => alterarCheque(r, 'em_poder', r.em_poder === 'advogado' ? 'plataforma' : 'advogado')} style={{ fontSize:11, padding:'4px 8px', borderRadius:6, border:'1px solid #e2e8f0', background:'white', color:'#475569', cursor:'pointer' }}>{r.em_poder === 'advogado' ? 'Passou para a plataforma' : 'Ficou com o advogado'}</button>
                                </div>
                              )}
                            </div>
                          ))}
                        </div>
                      )}
                      {role === 'admin' && recebimentos.saldo_restante > 0 && (
                        <form onSubmit={registrarRecebimentoManual} style={{ borderTop:'1px solid #e2e8f0', paddingTop:10, display:'flex', flexDirection:'column', gap:8 }}>
                          <div style={{ fontSize:11.5, fontWeight:700, color:'#334155' }}>Registrar recebimento manual (Pix externo, cheque...)</div>
                          <div style={{ display:'grid', gridTemplateColumns:'minmax(0, 1fr) minmax(0, 1fr)', gap:8 }}>
                            <select value={novoReceb.metodo} onChange={e=>setNovoReceb(p=>({...p,metodo:e.target.value}))} style={{ ...inp, fontSize:12 }}>
                              <option value="pix_externo">Pix (recebido fora do sistema)</option>
                              <option value="cheque">Cheque</option>
                              <option value="dinheiro">Dinheiro</option>
                              <option value="transferencia">Transferência</option>
                            </select>
                            <input value={novoReceb.valor} onChange={e=>setNovoReceb(p=>({...p,valor:maskMoedaDigitando(e.target.value)}))} style={{ ...inp, fontSize:12 }} placeholder="Valor (R$)"/>
                          </div>
                          {novoReceb.metodo === 'cheque' && (
                            <div style={{ display:'grid', gridTemplateColumns:'minmax(0, 1fr) minmax(0, 1fr)', gap:8 }}>
                              <input value={novoReceb.banco} onChange={e=>setNovoReceb(p=>({...p,banco:e.target.value}))} style={{ ...inp, fontSize:12 }} placeholder="Banco (ex.: SICOOB, Banco do Brasil)"/>
                              <input value={novoReceb.numero_cheque} onChange={e=>setNovoReceb(p=>({...p,numero_cheque:e.target.value}))} style={{ ...inp, fontSize:12 }} placeholder="Número do cheque"/>
                              <select value={novoReceb.em_poder} onChange={e=>setNovoReceb(p=>({...p,em_poder:e.target.value}))} style={{ ...inp, fontSize:12, gridColumn:'1 / -1' }}>
                                <option value="plataforma">O cheque fica com a plataforma (repasse quando compensar)</option>
                                <option value="advogado">O cheque fica com o advogado (abate da cota dele)</option>
                              </select>
                            </div>
                          )}
                          <input value={novoReceb.justificativa} onChange={e=>setNovoReceb(p=>({...p,justificativa:e.target.value}))} style={{ ...inp, fontSize:12 }} placeholder='Justificativa (ex.: "Pix recebido direto na conta pessoal em 16/09")' maxLength={500}/>
                          <input value={novoReceb.comprovante_url} onChange={e=>setNovoReceb(p=>({...p,comprovante_url:e.target.value}))} style={{ ...inp, fontSize:12 }} placeholder="Link do comprovante (opcional)"/>
                          {erroReceb && <div style={{ fontSize:11.5, color:'#dc2626', fontWeight:600 }}>{erroReceb}</div>}
                          <button type="submit" disabled={registrandoReceb} style={{ ...btn('#0D63DB'), fontSize:12, padding:'8px 16px', alignSelf:'flex-start', opacity: registrandoReceb ? 0.7 : 1 }}>
                            {registrandoReceb ? 'Registrando...' : 'Registrar recebimento'}
                          </button>
                        </form>
                      )}
                    </>
                  ) : null}
                </div>
              )}

              {/* Monitor da distribuição do êxito (só admin) */}
              {role === 'admin' && monitorExito && (
                <div style={{ marginTop:14, padding:'14px', background:'#f8fafc', borderRadius:10, border:'1px solid #e2e8f0' }}>
                  <div style={{ display:'flex', justifyContent:'space-between', alignItems:'center', marginBottom:8 }}>
                    <div style={{ fontSize:12.5, fontWeight:800, color:'#111' }}>Distribuição do êxito ({Number(monitorExito.total_pct).toFixed(2)}%)</div>
                    <span style={{ fontSize:10.5, fontWeight:700, padding:'2px 8px', borderRadius:999, background: monitorExito.distribuido ? '#dcfce7' : '#fef3c7', color: monitorExito.distribuido ? '#166534' : '#92400e' }}>
                      {monitorExito.distribuido ? 'Distribuído' : 'Projeção'}
                    </span>
                  </div>
                  <div style={{ fontSize:11, color:'#64748b', marginBottom:8 }}>
                    {monitorExito.distribuido ? 'Valores já creditados nesta venda.' : 'Projeção com base nos % vigentes. O admin recebe o saldo. Editável em Usuários → 💰 Êxito.'}
                  </div>
                  {!monitorExito.distribuido && (
                    <div style={{ marginBottom:10 }}>
                      {!arrematacao?.advogado_id && (
                        <div style={{ fontSize:11, color:'#92400e', background:'#fef3c7', borderRadius:8, padding:'6px 9px', marginBottom:6 }}>
                          Sem advogado/escritório vinculado: a fatia do jurídico está indo para o admin. Vincule antes de finalizar.
                        </div>
                      )}
                      <div style={{ display:'flex', gap:6 }}>
                        <select value={advExito} onChange={e => setAdvExito(e.target.value)} style={{ flex:1, minWidth:0, padding:'7px 9px', border:'1px solid #e2e8f0', borderRadius:8, fontSize:12 }}>
                          <option value="">— Sem advogado/escritório —</option>
                          {advogadosAtivos.map(a => (
                            <option key={a.id} value={a.id}>{a.razao_social ? `${a.razao_social} (${a.nome})` : a.nome}{a.cnpj ? ' · PJ' : ''}</option>
                          ))}
                        </select>
                        <button onClick={salvarAdvogadoExito} disabled={salvandoAdvExito || advExito === (arrematacao?.advogado_id || '')}
                          style={{ padding:'0 12px', border:'none', borderRadius:8, background:'#0D63DB', color:'white', fontWeight:700, fontSize:12, cursor:'pointer', opacity: (salvandoAdvExito || advExito === (arrematacao?.advogado_id || '')) ? 0.5 : 1 }}>
                          {salvandoAdvExito ? 'Salvando…' : 'Vincular'}
                        </button>
                      </div>
                      {advogadosAtivos.length === 0 && <div style={{ fontSize:10.5, color:'#94a3b8', marginTop:4 }}>Nenhum advogado ativo cadastrado ainda — aparece aqui assim que o escritório criar a conta com o papel de advogado.</div>}
                    </div>
                  )}
                  <table style={{ width:'100%', borderCollapse:'collapse', fontSize:12 }}>
                    <thead><tr style={{ color:'#94a3b8', textAlign:'left' }}>
                      <th style={{ padding:'4px 0', fontWeight:700 }}>Envolvido</th>
                      {!isMobile && <th style={{ padding:'4px 0', fontWeight:700 }}>Papel</th>}
                      <th style={{ padding:'4px 0', fontWeight:700, textAlign:'right' }}>%</th>
                      <th style={{ padding:'4px 0', fontWeight:700, textAlign:'right' }}>Valor</th>
                    </tr></thead>
                    <tbody>
                      {monitorExito.linhas.map((l, i) => (
                        <tr key={i} style={{ borderTop:'1px solid #e2e8f0' }}>
                          <td style={{ padding:'6px 0', color:'#334155', fontWeight:600 }}>{l.nome || '—'}{isMobile && <div style={{ color:'#64748b', fontWeight:400, textTransform:'capitalize' }}>{l.papel}</div>}</td>
                          {!isMobile && <td style={{ padding:'6px 0', color:'#64748b', textTransform:'capitalize' }}>{l.papel}</td>}
                          <td style={{ padding:'6px 0', textAlign:'right', fontWeight:700, color:'#111' }}>{Number(l.pct).toFixed(2)}%</td>
                          <td style={{ padding:'6px 0', textAlign:'right', fontWeight:800, color:'#059669' }}>{fmt(l.valor)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}

              {/* Serviços de cartório (07/10): registro e demais operações ligadas a ESTA arrematação.
                  Equipe contrata/cobra/protocola; o cliente acompanha e paga. */}
              {arrematacao?.id && (
                <div style={{ marginTop:14, padding:'14px', background:'#f8fafc', borderRadius:10, border:'1px solid #e2e8f0' }}>
                  <ServicosCartorio arrematacaoId={arrematacao.id} ehEquipe={['admin','analista','advogado'].includes(role)} ehAdmin={role === 'admin'} />
                </div>
              )}

              {/* Botão gerar procuração */}
              {arrematacao.honorarios_status === 'pago' && !procuracao && isCliente && (
                <div style={{ marginTop:16 }}>
                  <button onClick={gerarProcuracao} disabled={gerandoProc} style={{ ...btn('#0D63DB'), display:'flex', alignItems:'center', gap:6 }}>
                    {gerandoProc ? <Loader2 size={13} style={{animation:'spin 1s linear infinite'}}/> : <FileText size={13}/>}
                    Gerar Procuração
                  </button>
                </div>
              )}
              {arrematacao.honorarios_status !== 'pago' && isCliente && (
                <div style={{ marginTop:12, padding:'12px 14px', background:'#eff6ff', borderRadius:10, border:'1px solid #bfdbfe' }}>
                  <div style={{ fontSize:12, color:'#084BA6', marginBottom:10 }}>
                    Após a confirmação do pagamento dos honorários, o botão de gerar procuração será liberado.
                  </div>
                  <div style={{ display:'flex', gap:8, alignItems:'center', flexWrap:'wrap' }}>
                    <a href={linkHonorario} style={{ ...btn('#0D63DB'), display:'inline-flex', alignItems:'center', gap:6, textDecoration:'none' }}>
                      <ExternalLink size={13}/> Pagar honorários agora
                    </a>
                    <button onClick={copiarLinkHonorario} style={{ ...btn(linkHonorarioCopiado ? '#059669' : '#64748b'), display:'flex', alignItems:'center', gap:6 }}>
                      {linkHonorarioCopiado ? <Check size={13}/> : <Copy size={13}/>}
                      {linkHonorarioCopiado ? 'Copiado' : 'Copiar link'}
                    </button>
                  </div>
                </div>
              )}
            </div>
          ) : (
            <div style={{ paddingTop:14 }}>
              <div style={{ fontSize:13, color:'#64748b', marginBottom:16 }}>
                Após se habilitar no leiloeiro e arrematar, registre a arrematação aqui para iniciar o processo de honorários e procuração.
              </div>
              <div style={{ display:'flex', flexDirection:'column', gap:12 }}>
                <div>
                  <label style={lbl}>Tipo de Leilão</label>
                  <select value={arrForm.tipo_leilao} onChange={e=>setArrForm(p=>({...p,tipo_leilao:e.target.value}))} style={inp}>
                    <option value="judicial">Judicial</option>
                    <option value="extrajudicial">Extrajudicial</option>
                    <option value="venda_direta">Venda direta</option>
                  </select>
                </div>
                <div>
                  <label style={lbl}>Valor Arrematado (R$)</label>
                  <input value={arrForm.valor_arrematado} onChange={e=>setArrForm(p=>({...p,valor_arrematado:maskMoedaDigitando(e.target.value)}))} style={inp} placeholder="0,00"/>
                </div>
                {arrForm.valor_arrematado && (() => {
                  const valorNum = parseFloat(String(arrForm.valor_arrematado).replace(/\./g,'').replace(',','.')) || 0;
                  const calc = honorarioExito(valorNum, { ...honorariosConfig, honorario_minimo: Number(honorariosConfig.honorario_minimo) || 7000 });
                  const estimado = calc.honorario;
                  const aplicouMinimo = calc.aplicou === 'minimo';
                  const base = Number(honorariosConfig.total_pct) || 10;
                  return (
                    <div style={{ padding:'10px 14px', background:'#f0fdf4', borderRadius:8, fontSize:12, color:'#166534' }}>
                      Honorários estimados ({calc.pct}% — faixa do valor): <strong>{fmt(estimado)}</strong>
                      {aplicouMinimo && <span style={{ marginLeft:6, fontSize:10.5, color:'#92400e', fontWeight:700 }}>(honorário mínimo aplicado)</span>}
                      {calc.aplicou === 'faixa_anterior' && <span style={{ marginLeft:6, fontSize:10.5, color:'#92400e', fontWeight:700 }}>(piso da faixa anterior)</span>}
                      <div style={{ fontSize:11, marginTop:4, color:'#64748b' }}>
                        Fatias do honorário: Admin {Math.round(Number(honorariosConfig.admin_pct) / base * 100)}% · Advogado {Math.round(Number(honorariosConfig.advogado_pct) / base * 100)}% · Analista {Math.round(Number(honorariosConfig.analista_pct) / base * 100)}%
                      </div>
                    </div>
                  );
                })()}
                <div>
                  <label style={lbl}>Compra em nome</label>
                  <div style={{ display:'flex', gap:10 }}>
                    <label style={{ display:'flex', alignItems:'center', gap:6, fontSize:13, cursor:'pointer' }}>
                      <input type="radio" checked={arrForm.em_nome_proprio} onChange={()=>setArrForm(p=>({...p,em_nome_proprio:true}))}/>Próprio
                    </label>
                    <label style={{ display:'flex', alignItems:'center', gap:6, fontSize:13, cursor:'pointer' }}>
                      <input type="radio" checked={!arrForm.em_nome_proprio} onChange={()=>setArrForm(p=>({...p,em_nome_proprio:false}))}/>Terceiro
                    </label>
                  </div>
                </div>
                {!arrForm.em_nome_proprio && (
                  <div style={{ display:'flex', flexDirection:'column', gap:10, padding:'12px', background:'#f8fafc', borderRadius:10 }}>
                    <div><label style={lbl}>Nome do Beneficiário</label><input value={arrForm.beneficiario_nome} onChange={e=>setArrForm(p=>({...p,beneficiario_nome:e.target.value}))} style={inp} placeholder="Nome completo"/></div>
                    <div><label style={lbl}>CPF do Beneficiário</label><input value={arrForm.beneficiario_cpf} onChange={e=>setArrForm(p=>({...p,beneficiario_cpf:e.target.value}))} style={inp} placeholder="000.000.000-00"/></div>
                    <div><label style={lbl}>Qualificação</label><input value={arrForm.beneficiario_qualif} onChange={e=>setArrForm(p=>({...p,beneficiario_qualif:e.target.value}))} style={inp} placeholder="Nacionalidade, estado civil, profissão"/></div>
                    <div><label style={lbl}>Endereço</label><input value={arrForm.beneficiario_endereco} onChange={e=>setArrForm(p=>({...p,beneficiario_endereco:e.target.value}))} style={inp} placeholder="Endereço completo"/></div>
                  </div>
                )}
                <div>
                  <label style={lbl}>Anexar documento ({arrForm.tipo_leilao === 'judicial' ? 'Auto de Arrematação' : 'Boleto'})</label>
                  <input type="file" accept={ACEITA_DOCUMENTO} onChange={e=>{ const f = e.target.files?.[0] || null; setArrFile(f); setArrFileNome(f?.name || ''); }} style={{ fontSize:12, maxWidth:'100%' }}/>
                  {arrFileNome && <div style={{ fontSize:11, color:'#64748b', marginTop:4 }}>{arrFileNome}</div>}
                </div>
                <button onClick={salvarArrematacao} disabled={salvandoArr} style={{ ...btn('#059669'), alignSelf:'flex-start', display:'flex', alignItems:'center', gap:6 }}>
                  {salvandoArr ? <Loader2 size={13} style={{animation:'spin 1s linear infinite'}}/> : <Gavel size={13}/>}
                  Registrar Arrematação
                </button>
              </div>
            </div>
          )}
        </Secao>
      </div>

      {/* Seção 6: Procuração */}
      {procuracao && (
        <div style={{ marginBottom:12 }}>
          <Secao
            title="Procuração"
            icon={FileText}
            color="#7c3aed"
            open={secOpen.proc}
            onToggle={() => toggleSec('proc')}
            badge={procuracao.assinado ? 'Assinada' : 'Aguardando assinatura'}
          >
            <div style={{ paddingTop:14 }}>
              <div style={{ padding:'16px', background:'#f8fafc', borderRadius:10, border:'1px solid #e2e8f0', fontSize:12, color:'#475569', lineHeight:1.7, whiteSpace:'pre-wrap', maxHeight:400, overflow:'auto', marginBottom:14 }}>
                {procuracao.conteudo_md}
              </div>
              {!procuracao.assinado && isCliente && (
                <button onClick={assinarProcuracao} style={{ ...btn('#7c3aed'), display:'flex', alignItems:'center', gap:6 }}>
                  <Check size={14}/> Assinar Procuração
                </button>
              )}
              {procuracao.assinado && (
                <div style={{ display:'flex', alignItems:'center', gap:8, color:'#10b981', fontWeight:700, fontSize:13 }}>
                  <CheckCircle2 size={16}/> Assinada em {fmtDate(procuracao.assinado_em)}
                </div>
              )}
            </div>
          </Secao>
        </div>
      )}

      {/* Seção 7: Atendimento / Chat */}
      <div style={{ marginBottom:12 }}>
        <Secao
          title="Atendimento"
          icon={MessageSquare}
          color="#0891b2"
          open={secOpen.chat}
          onToggle={() => toggleSec('chat')}
          badge={msgs.length > 0 ? `${msgs.length} mensagem(ns)` : 'Canal aberto'}
          disabled={isCliente && !reuniao1}
        >
          <div style={{ paddingTop:14 }}>
            {arrematacao && (
              <div style={{ padding:'8px 12px', background:'#ecfdf5', borderRadius:8, fontSize:11, color:'#166534', fontWeight:600, marginBottom:12 }}>
                Arrematação em andamento
              </div>
            )}
            <div ref={chatRef} style={{ height:280, overflow:'auto', display:'flex', flexDirection:'column', gap:8, padding:'10px', background:'#f8fafc', borderRadius:10, border:'1px solid #e2e8f0', marginBottom:10 }}>
              {msgs.length === 0 && (
                <div style={{ textAlign:'center', color:'#94a3b8', fontSize:12, marginTop:'auto', marginBottom:'auto' }}>Nenhuma mensagem ainda.</div>
              )}
              {msgs.map(m => {
                const meu = m.remetente_id === user?.id;
                return (
                  <div key={m.id} style={{ alignSelf: meu ? 'flex-end' : 'flex-start', maxWidth:'80%' }}>
                    {/* `perfis` nunca vinha preenchido (a leitura faz `select('*')`) → TODA
                        mensagem do outro lado aparecia como "Sistema". O nome está em
                        `autor_nome`, gravado no próprio registro. */}
                    {!meu && <div style={{ fontSize:10, color:'#94a3b8', marginBottom:2 }}>{m.autor_nome || 'Sistema'}</div>}
                    <div style={{ padding:'8px 12px', borderRadius: meu ? '12px 12px 2px 12px' : '12px 12px 12px 2px', background: meu ? '#0D63DB' : 'white', color: meu ? 'white' : '#111111', fontSize:13, border: meu ? 'none' : '1px solid #e2e8f0' }}>
                      {m.texto}
                    </div>
                    {/* a coluna é `criado_em`; `created_at` não existe → data em branco. */}
                    <div style={{ fontSize:10, color:'#94a3b8', marginTop:2, textAlign: meu ? 'right' : 'left' }}>{fmtDate(m.criado_em)}</div>
                  </div>
                );
              })}
            </div>
            <div style={{ display:'flex', gap:8 }}>
              <input
                value={chatInput}
                onChange={e=>setChatInput(e.target.value)}
                onKeyDown={e=>e.key==='Enter'&&!e.shiftKey&&enviarMsg()}
                placeholder="Digite sua mensagem..."
                style={{ ...inp, flex:1 }}
              />
              <button onClick={enviarMsg} disabled={enviando || !chatInput.trim()} style={{ ...btn(), padding:'9px 16px', display:'flex', alignItems:'center', gap:6 }}>
                {enviando ? <Loader2 size={13} style={{animation:'spin 1s linear infinite'}}/> : <Send size={14}/>}
              </button>
            </div>
          </div>
        </Secao>
      </div>

    </div>
  );
}

// ─── Checklist Jurídico (advogado) ────────────────────────────────────────────
function ChecklistJuridico({ juridica, casoId, onSalvo }) {
  // Sem "custo estimado de desocupação" (decisão do dono, 20/10): o custo da desocupação são os
  // honorários de 10%, divididos pela equipe conforme Admin → honorários. A coluna foi apagada no banco.
  const [form, setForm] = useState({
    debitos_iptu_valor: juridica.debitos_iptu_valor || '',
    debitos_cond_valor: juridica.debitos_cond_valor || '',
    hierarquia_ok: juridica.hierarquia_ok ?? null,
    red_flags: juridica.red_flags || '',
    nivel_risco: juridica.nivel_risco || '',
    acoes_pos_arremate: juridica.acoes_pos_arremate || '',
    resultado: juridica.resultado || '',
    ressalvas: juridica.ressalvas || '',
  });
  const [salvando, setSalvando] = useState(false);
  const [msg, setMsg] = useState('');

  const salvar = async (entregar=false) => {
    setSalvando(true);
    try {
      const upd = {
        ...form,
        debitos_iptu_valor: form.debitos_iptu_valor ? parseFloat(form.debitos_iptu_valor) : null,
        debitos_cond_valor: form.debitos_cond_valor ? parseFloat(form.debitos_cond_valor) : null,
        ...(entregar ? { entregue_em: new Date().toISOString() } : {}),
      };
      await supabase.from('analise_juridica').update(upd).eq('caso_id', casoId);
      if (entregar) {
        await supabase.from('casos').update({ status_etapa:'juridico_concluido' }).eq('id', casoId);
      }
      setMsg(entregar ? 'Parecer entregue! Cliente e analista foram notificados.' : 'Rascunho salvo.');
      await onSalvo();
    } catch (e) {
      setMsg(`Erro: ${e.message}`);
    } finally {
      setSalvando(false);
    }
  };

  const f = (k,v) => setForm(p=>({...p,[k]:v}));
  const inp2 = { width:'100%', padding:'8px 10px', border:'1px solid #e2e8f0', borderRadius:7, fontSize:12, background:'white', color:'#111111', boxSizing:'border-box' };

  return (
    <div style={{ marginTop:14 }}>
      <div style={{ fontWeight:700, fontSize:13, color:'#111111', marginBottom:12 }}>Checklist Jurídico</div>

      {/* Seção 5: débitos e hierarquia */}
      <div style={{ background:'#f8fafc', borderRadius:10, padding:'14px', marginBottom:10 }}>
        <div style={{ fontSize:11, fontWeight:700, color:'#64748b', marginBottom:10, textTransform:'uppercase' }}>Seção 5, Débitos e Hierarquia</div>
        <div style={{ display:'grid', gridTemplateColumns:'minmax(0, 1fr) minmax(0, 1fr)', gap:10, marginBottom:10 }}>
          <div><label style={lbl}>Débitos IPTU (R$)</label><input value={form.debitos_iptu_valor} onChange={e=>f('debitos_iptu_valor',e.target.value)} style={inp2} placeholder="0.00"/></div>
          <div><label style={lbl}>Débitos Condomínio (R$)</label><input value={form.debitos_cond_valor} onChange={e=>f('debitos_cond_valor',e.target.value)} style={inp2} placeholder="0.00"/></div>
        </div>
        <div><label style={lbl}>Hierarquia de créditos OK?</label>
          <div style={{ display:'flex', gap:10 }}>
            {[['true','Sim'],['false','Não'],['','-']].map(([v,l]) => (
              <label key={v} style={{ display:'flex', alignItems:'center', gap:4, fontSize:12, cursor:'pointer' }}>
                <input type="radio" checked={String(form.hierarquia_ok)===v} onChange={()=>f('hierarquia_ok',v==='true'?true:v==='false'?false:null)}/>{l}
              </label>
            ))}
          </div>
        </div>
      </div>

      {/* Seção 6: Conclusão */}
      <div style={{ background:'#f8fafc', borderRadius:10, padding:'14px', marginBottom:12 }}>
        <div style={{ fontSize:11, fontWeight:700, color:'#64748b', marginBottom:10, textTransform:'uppercase' }}>Seção 6, Conclusão</div>
        <div style={{ marginBottom:10 }}><label style={lbl}>Red flags identificadas</label><textarea value={form.red_flags} onChange={e=>f('red_flags',e.target.value)} rows={2} style={{...inp2,resize:'vertical'}} placeholder="Descreva riscos ocultos identificados"/></div>
        <div style={{ marginBottom:10 }}>
          <label style={lbl}>Nível de Risco</label>
          <select value={form.nivel_risco} onChange={e=>f('nivel_risco',e.target.value)} style={inp2}>
            <option value="">Selecione</option>
            <option value="baixo">Baixo</option>
            <option value="medio">Médio</option>
            <option value="alto">Alto</option>
          </select>
        </div>
        <div style={{ marginBottom:10 }}>
          <label style={lbl}>Parecer</label>
          <select value={form.resultado} onChange={e=>f('resultado',e.target.value)} style={inp2}>
            <option value="">Selecione</option>
            <option value="recomendo">Recomendo</option>
            <option value="recomendo_ressalvas">Recomendo com Ressalvas</option>
            <option value="nao_recomendo">Não Recomendo</option>
          </select>
        </div>
        <div style={{ marginBottom:10 }}><label style={lbl}>Ressalvas</label><textarea value={form.ressalvas} onChange={e=>f('ressalvas',e.target.value)} rows={2} style={{...inp2,resize:'vertical'}} placeholder="Ressalvas ou condições para recomendação"/></div>
        <div style={{ marginBottom:10 }}><label style={lbl}>Ações pós-arremate recomendadas</label><textarea value={form.acoes_pos_arremate} onChange={e=>f('acoes_pos_arremate',e.target.value)} rows={2} style={{...inp2,resize:'vertical'}} placeholder="Ex: imissão na posse, baixa de hipoteca, etc."/></div>
      </div>

      {msg && <div style={{ padding:'8px 12px', background: msg.startsWith('Erro') ? '#fef2f2' : '#f0fdf4', borderRadius:8, fontSize:12, color: msg.startsWith('Erro') ? '#991b1b' : '#166534', marginBottom:10 }}>{msg}</div>}

      <div style={{ display:'flex', gap:10 }}>
        <button onClick={() => salvar(false)} disabled={salvando} style={{ ...btn('#64748b'), fontSize:12, display:'flex', alignItems:'center', gap:5 }}>
          {salvando ? <Loader2 size={12} style={{animation:'spin 1s linear infinite'}}/> : <Save size={12}/>}Salvar Rascunho
        </button>
        <button onClick={() => salvar(true)} disabled={salvando || !form.resultado || !form.nivel_risco} style={{ ...btn('#d97706'), fontSize:12, display:'flex', alignItems:'center', gap:5 }}>
          <Check size={12}/>Entregar Parecer
        </button>
      </div>
    </div>
  );
}
