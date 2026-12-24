import React from 'react';
import { useNavigate, useLocation, useSearchParams } from 'react-router-dom';
import { Home, Search, Plus, Building2, FileText, DollarSign, X, Trash2, UploadCloud, ArrowUpCircle, ArrowDownCircle, ExternalLink, Loader2, ChevronLeft, TrendingUp, Paperclip, User, Target, Landmark, Link2 } from 'lucide-react';
import { supabase } from '../utils/supabase';
import { apiCall } from '../utils/apiCall';
import { useAuth } from '../contexts/AuthContext';
import { useAnalises } from '../contexts/AnalisesContext';
import ServicosCartorio from '../components/ServicosCartorio';
import RegistroChecklist from '../components/RegistroChecklist';
import LinkDocumentos from '../components/LinkDocumentos';
import MatriculaLeitura from '../components/MatriculaLeitura';
import CartorioCobrancas from '../components/CartorioCobrancas';
import ItbiPrefeitura from '../components/ItbiPrefeitura';
import { useIsMobile } from '../utils/useIsMobile';
import FotoImovel from '../components/FotoImovel';
import AndamentoProcessoCaso from '../components/AndamentoProcessoCaso';
import PagamentoArremate from '../components/PagamentoArremate';
import { VeiculoClienteDetalhe, EtapasImovel } from '../components/SituacaoOperacao';
import { ACEITA_DOCUMENTO } from '../utils/arquivo';
import { ANEXO_COM_ARQUIVO } from '../utils/docUrl';

const brl = (v) => `R$ ${Number(v || 0).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const STATUS = {
  arrematado: { l: 'Arrematado', c: '#0D63DB', bg: '#dbeafe' },
  reforma:    { l: 'Em reforma', c: '#b45309', bg: '#fef3c7' },
  alugado:    { l: 'Alugado',    c: '#7c3aed', bg: '#ede9fe' },
  venda:      { l: 'À venda',    c: '#0d9488', bg: '#ccfbf1' },
  concluido:  { l: 'Concluído',  c: '#15803d', bg: '#dcfce7' },
};
// SITUAÇÃO DA OPERAÇÃO (19/12, dono: "não está bem sinalizado a situação de cada uma"). Mesma régua da tela de
// Assessorados (api/admin-assessorados.js): imóvel conclui com imissão de posse E registro; veículo com retirada E
// transferência (regra_negocio 'veiculo.operacao_concluida'). Imóvel sem caso de assessoria e já vendido = concluído.
const VEIC_ETAPA = { arrematado: 'Arrematado', pagamento_confirmado: 'Pagamento confirmado', documentos_retirada: 'Docs de retirada',
  retirada_liberada: 'Retirada liberada', retirada_agendada: 'Retirada agendada', retirado: 'Retirado', vistoria: 'Vistoria',
  transferencia: 'Transferência no DETRAN', documentado: 'Documento em nome', concluido: 'Concluído' };
const VEIC_CONCLUIDO = ['documentado', 'concluido'];
const VEIC_RETIRADO = ['retirado', 'vistoria', 'transferencia', 'documentado', 'concluido'];
const SIT_COR = { andamento: ['#eff6ff', '#0D63DB'], concluida: ['#dcfce7', '#15803d'] };
const mesAno = (d) => (d ? new Date(`${String(d).slice(0, 10)}T12:00:00`).toLocaleDateString('pt-BR', { month: '2-digit', year: 'numeric' }) : '');
function casoDoImovel(a, casos) {
  const v = Number(a.valor_arrematacao) || 0;
  return (casos || []).find((c) => (a.imovel_id && String(c.imovel_id) === String(a.imovel_id))
    || (v > 0 && Number(c.imovel_valor) === v && (c.arrematado_em || c.posse_em || c.registro_em))) || null;
}
function situacaoImovel(a, casos) {
  const caso = casoDoImovel(a, casos);
  const vendido = a.destino === 'venda' && Number(a.revenda_valor) > 0 ? ` · vendido em ${mesAno(a.revenda_data || a.destino_data)}` : '';
  if (caso) {
    if (caso.posse_em && caso.registro_em) return { k: 'concluida', l: `Concluída · posse e registro${vendido}` };
    const falta = [!caso.posse_em && 'posse', !caso.registro_em && 'registro'].filter(Boolean).join(' e ');
    return { k: 'andamento', l: `Em andamento · falta ${falta}${vendido}` };
  }
  if (a.status === 'concluido' || vendido) return { k: 'concluida', l: `Concluída${vendido}` };
  return { k: 'andamento', l: 'Em andamento' };
}
function situacaoVeiculo(v) {
  if (VEIC_CONCLUIDO.includes(v.etapa)) return { k: 'concluida', l: 'Concluída · retirado e transferido' };
  return { k: 'andamento', l: VEIC_RETIRADO.includes(v.etapa) ? 'Em andamento · falta transferência' : 'Em andamento · falta retirada e transferência' };
}
const CATEGORIAS = ['Arrematação', 'Honorários advocatícios', 'Taxa do leiloeiro', 'ITBI / Registro', 'Reforma', 'IPTU', 'Condomínio', 'Débitos assumidos', 'Venda', 'Aluguel recebido', 'Outro'];
// Tipo de leilão (22/09, pedido do dono): judicial/extrajudicial/venda direta na lista, e o
// número do processo quando judicial — só faz sentido lá (execução fiscal/civil tem processo;
// venda direta/leilão extrajudicial de banco não tem).
const MODALIDADE_LABEL = { judicial: 'Judicial', extrajudicial: 'Extrajudicial', venda_direta: 'Venda direta', venda_online: 'Venda online', licitacao_aberta: 'Licitação aberta' };
// Documentos do ciclo do arremate — ficam permanentes (nunca apagados) e alimentam
// a IA. Judicial: auto/carta. Extrajudicial: boleto sinal/aquisição, contrato do
// banco (financiado), escritura (lavratura) e matrícula registrada.
// 18/09: "(extrajudicial)" saiu de boleto_sinal/boleto_aquisicao — leilão judicial também tem
// sinal e aquisição à vista, o rótulo antigo estava errado (correção do dono).
const DOC_TIPOS = [
  ['auto_arrematacao', 'Auto de arrematação (judicial)'],
  ['carta_arrematacao', 'Carta de arrematação (judicial)'],
  ['boleto_sinal', 'Boleto do sinal'],
  ['boleto_aquisicao', 'Boleto da aquisição'],
  // Parcelas (16/10, dono): a guia e o comprovante de cada parcela ligam-se sozinhos à parcela do cronograma.
  ['guia_parcela', 'Guia de parcela (depósito judicial)'],
  ['comprovante_parcela', 'Comprovante de pagamento de parcela'],
  ['comprovante_pagamento', 'Comprovante de pagamento (outros)'],
  ['contrato_banco', 'Contrato do banco (financiado)'],
  ['escritura', 'Escritura / lavratura'],
  // 10/12 (dono): o cartório exige o ITBI pago para registrar — entra na lista da aba Registro.
  ['itbi', 'Guia do ITBI paga'],
  ['matricula_registrada', 'Matrícula registrada'],
  ['edital', 'Edital'],
  ['matricula', 'Matrícula'],
  ['outro', 'Outro documento'],
];
const DOC_TIPO_LABEL = Object.fromEntries(DOC_TIPOS.map(([v, l]) => [v, l]));

// Quando o documento foi anexado (pedido do dono, 15/12), no horário de Brasília. Sem data válida, não mostra nada.
const anexadoEm = (iso) => {
  const d = iso ? new Date(iso) : null;
  if (!d || Number.isNaN(d.getTime())) return '';
  const tz = { timeZone: 'America/Sao_Paulo' };
  const dia = d.toLocaleDateString('pt-BR', tz);
  // Meia-noite EXATA = só o dia é conhecido (data corrigida à mão): mostrar a hora seria inventar precisão.
  if (d.getTime() % 86400000 === 3 * 3600000) return `Anexado em ${dia}`;
  return `Anexado em ${dia} às ${d.toLocaleTimeString('pt-BR', { ...tz, hour: '2-digit', minute: '2-digit' })}`;
};

// Documentos PESSOAIS do arrematante (RG, CPF, comprovante…) — diferente dos documentos do
// IMÓVEL acima. Anexados pela equipe (ver /api/doc-pessoal), gravados em `usuario_docs`.
const DOC_PESSOAL_TIPOS = [
  ['pessoal_rg_cnh', 'RG ou CNH'],
  ['pessoal_cpf', 'CPF'],
  ['pessoal_comprovante_residencia', 'Comprovante de residência'],
  ['pessoal_certidao', 'Certidão de estado civil (casamento/nascimento)'],
  ['pessoal_procuracao', 'Procuração'],
  ['pessoal_renda', 'Comprovante de renda (contracheque, pró-labore, IR)'],
  ['pessoal_outro', 'Outro documento pessoal'],
];
const DOC_PESSOAL_LABEL = Object.fromEntries(DOC_PESSOAL_TIPOS.map(([v, l]) => [v, l]));

// Números da operação: avaliação, valor de mercado (relatório), arrematação, lucro.
function StatOp({ label, valor, cor, sub }) {
  return (
    <div style={{ flex: 1, minWidth: 130, background: '#f8fafc', borderRadius: 10, padding: '10px 12px' }}>
      <div style={{ fontSize: 10.5, fontWeight: 700, color: '#64748b', textTransform: 'uppercase', letterSpacing: 0.3 }}>{label}</div>
      <div style={{ fontSize: 16, fontWeight: 900, color: cor || '#111' }}>{valor == null ? '—' : brl(valor)}</div>
      {sub && <div style={{ fontSize: 10.5, color: cor || '#94a3b8', fontWeight: 700 }}>{sub}</div>}
    </div>
  );
}

// ─────────────────────────────────────────────────────────────────────────────
// Tela do arremate (dedicada): números da operação + Lançamentos + Documentos
// ─────────────────────────────────────────────────────────────────────────────
// `arrematados.imovel_id` é TEXT, mas as tabelas com que ele casa (`imovel_anexos.imovel_id`,
// `analises_mercado.imovel_id`, `imoveis_leilao.id`) são UUID. Um id LOCAL de portfólio
// (`tsn_<ts>_<rand>`, gerado no Analise.jsx) cabia na coluna e passava no insert — e depois
// quebrava toda consulta que o usasse, com PostgREST 400 `22P02`. Como o supabase-js devolve
// `{data:null,error}` e boa parte do código só desestrutura `data`, o erro virava lista vazia:
// UM arremate ruim zerava `0 docs` e as avaliações da LISTA INTEIRA. Este guarda separa o que
// é chave de banco do que é id local. (10/08)
const ehUuid = (v) => typeof v === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);

// `podeRemover` espelha a policy `imovel_anexos_delete` (admin/analista). Não é cosmético:
// mostrar lixeira para quem o banco não autoriza produz a mentira do "removido" que volta.
function Detalhe({ arr, onBack, onChange, soLeitura, podeRemover = false, permitirAnexo = !soLeitura, ehEquipe = false, caso = null }) {
  const [aba, setAba] = React.useState(arr._abaInicial || 'lancamentos');
  // Contratos VINCULADOS a esta arrematação (aparecem junto dos documentos, mesmo assinados).
  const [contratosVinc, setContratosVinc] = React.useState([]); // só LEITURA (vincular é no módulo de Contratos)
  const [lancs, setLancs] = React.useState([]);
  const [loading, setLoading] = React.useState(true);
  const [lancsErro, setLancsErro] = React.useState(false); // leitura FALHOU (≠ nenhum lançamento)
  const [docs, setDocs] = React.useState([]);
  const [docsLoading, setDocsLoading] = React.useState(true);
  const [docsErro, setDocsErro] = React.useState(false);
  const [enviando, setEnviando] = React.useState(false);
  const [docTipo, setDocTipo] = React.useState('auto_arrematacao');
  // Documentos PESSOAIS do arrematante (RG/CPF/comprovante) saíram daqui (22/09, pedido do
  // dono: "eles servem para qualquer arrematação e não somente a que esta em andamento") —
  // viraram o painel DocsPessoaisPainel, aberto por user_id na tela-lista, não por arremate.
  // Descrição opcional do anexo (16/09, pedido do dono: comprovante de pagamento do
  // leiloeiro varia de propósito — sinal, saldo, taxa — e sem descrição a lista de
  // documentos perde a rastreabilidade de qual é qual).
  const [docDescricao, setDocDescricao] = React.useState('');
  const [imovelId, setImovelId] = React.useState(arr.imovel_id || null);
  const [nums, setNums] = React.useState({ avaliacao: null, valorMercado: null });
  const [novo, setNovo] = React.useState({ tipo: 'saida', categoria: 'Reforma', descricao: '', valor: '', data: new Date().toISOString().slice(0, 10) });
  // Comprovante do lançamento (18/09, pedido do dono: "não tem um campo aqui de comprovante
  // para vincular aos pagamentos") — opcional, sobe junto com o "Adicionar" abaixo.
  const [comprovanteFile, setComprovanteFile] = React.useState(null);
  const [enviandoLanc, setEnviandoLanc] = React.useState(false);
  // Revenda: valor real de venda do imóvel arrematado → amostra do Índice + gabarito.
  // Destino do imóvel (28/09, pedido do dono): venda, locação ou uso próprio.
  const [revenda, setRevenda] = React.useState({ open: false, destino: 'venda', valor: '', mes: new Date().toISOString().slice(0, 7), enviando: false, ok: !!(arr.revenda_valor || arr.destino), erro: '' });
  const enviarRevenda = async () => {
    // "R$ 320.000,00" precisa virar 320000, não 32.000.000. O parse antigo removia TODO
    // não-dígito, então os centavos viravam ordem de grandeza (100x) — e este valor é
    // justamente o gabarito que calibra a precisão das estimativas futuras (ver o texto
    // logo abaixo do botão). Mesma regra do addLanc e do NovoArrematado nesta tela.
    const valor = Number(String(revenda.valor).replace(/\./g, '').replace(',', '.').replace(/[^\d.]/g, ''));
    const semValor = revenda.destino === 'uso_proprio';
    if (!semValor && (!valor || valor <= 0)) { setRevenda(r => ({ ...r, erro: r.destino === 'locacao' ? 'Informe o aluguel mensal.' : 'Informe o valor da revenda.' })); return; }
    if (!/^\d{4}-\d{2}$/.test(revenda.mes)) { setRevenda(r => ({ ...r, erro: 'Informe o mês/ano.' })); return; }
    setRevenda(r => ({ ...r, enviando: true, erro: '' }));
    try {
      const { data: { session } } = await supabase.auth.getSession();
      const res = await fetch('/api/sinalizar-revenda', {
        method: 'POST', headers: { 'Content-Type': 'application/json', ...(session?.access_token ? { Authorization: `Bearer ${session.access_token}` } : {}) },
        body: JSON.stringify({ arrematado_id: arr.id, imovel_id: arr.imovel_id || imovelId, destino: revenda.destino, valor: semValor ? null : valor, data_mes: revenda.mes }),
      });
      const d = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(d.error || 'Falha ao registrar.');
      setRevenda(r => ({ ...r, enviando: false, ok: true, open: false }));
      onChange?.({ ...arr, destino: revenda.destino, destino_data: `${revenda.mes}-01`,
        ...(revenda.destino === 'venda' ? { revenda_valor: valor } : revenda.destino === 'locacao' ? { aluguel_valor: valor } : {}) });
    } catch (e) { setRevenda(r => ({ ...r, enviando: false, erro: e.message })); }
  };

  // 19/10 (forma 2): `{ data }` sem `error` fazia a falha de leitura virar "Nenhum lançamento
  // ainda" e saldo R$ 0 — o cliente relançava o que já estava no banco.
  const carregarLancs = React.useCallback(async () => {
    setLoading(true);
    const { data, error } = await supabase.from('arrematado_lancamentos').select('*').eq('arrematado_id', arr.id).order('data', { ascending: false });
    if (error) { console.error('[arrematados] leitura dos lançamentos falhou:', error.message); setLancsErro(true); }
    else { setLancs(Array.isArray(data) ? data : []); setLancsErro(false); }
    setLoading(false);
  }, [arr.id]);
  React.useEffect(() => { carregarLancs(); }, [carregarLancs]);

  // Documentos do arremate: fonte única = imovel_anexos (é o que a atribuição gravou
  // e o que a IA lê). Assim os anexos incluídos na atribuição aparecem aqui.
  const carregarDocs = React.useCallback(async () => {
    // Só consulta com uuid: com `tsn_…` o PostgREST devolve 400 e a lista ficava vazia sem
    // nenhum aviso — o cliente via "nenhum documento" num arremate que tinha edital e matrícula.
    if (!ehUuid(imovelId)) { setDocs([]); setDocsLoading(false); return; }
    setDocsLoading(true);
    const { data, error } = await supabase.from('imovel_anexos')
      .select('id,tipo,nome,storage_path,validacao,descricao,criado_em')
      .eq('imovel_id', imovelId).or(ANEXO_COM_ARQUIVO).order('criado_em', { ascending: true });
    // 19/10 (forma 2): falha de leitura aparecia como "nenhum documento" e convidava a reenviar carta/matrícula
    // (tipos únicos — o reenvio SUBSTITUI). Em erro, mantém a lista que havia e avisa.
    if (error) { console.error('[arrematados] leitura dos documentos falhou:', error.message); setDocsErro(true); }
    else { setDocs(Array.isArray(data) ? data : []); setDocsErro(false); }
    setDocsLoading(false);
  }, [imovelId]);
  // Valida UM anexo (a IA confere se é mesmo desta arrematação). Chamado logo após
  // o upload. Best-effort — não bloqueia nem quebra o envio.
  const validarAnexo = async (anexoId) => {
    if (!anexoId) return;
    try {
      const { data: { session } } = await supabase.auth.getSession();
      await fetch('/api/validar-anexos-arremate', { method: 'POST', headers: { 'Content-Type': 'application/json', ...(session?.access_token ? { Authorization: `Bearer ${session.access_token}` } : {}) }, body: JSON.stringify({ anexo_id: anexoId }) });
    } catch { /* validação é best-effort */ }
  };
  React.useEffect(() => { carregarDocs(); }, [carregarDocs]);

  // Contratos VINCULADOS a esta arrematação (aparecem junto dos documentos — mesmo já assinados).
  const carregarContratos = React.useCallback(async () => {
    if (!arr.imovel_id || !arr.user_id) { setContratosVinc([]); return; }
    // Cancelado NÃO entra (01/10, dono): o termo combinado antigo do Marcos, cancelado em 30/09,
    // aparecia como "Aguardando assinatura" ao lado do termo novo — "dois contratos de assessoria".
    const { data, error } = await supabase.from('contratos_link')
      .select('id,titulo,status,token,contrato_grupo_id,assinado_em,criado_em')
      .eq('arremate_imovel_id', arr.imovel_id).eq('arremate_user_id', arr.user_id)
      .neq('status', 'cancelado')
      .order('criado_em', { ascending: true });
    if (error) { console.warn('[arrematados] contratos vinculados:', error.message); setContratosVinc([]); return; }
    const vistos = new Set(); const uniq = [];
    (Array.isArray(data) ? data : []).forEach(c => { const k = c.contrato_grupo_id || c.id; if (!vistos.has(k)) { vistos.add(k); uniq.push(c); } });
    setContratosVinc(uniq);
  }, [arr.imovel_id, arr.user_id]);
  React.useEffect(() => { carregarContratos(); }, [carregarContratos]);

  // A ATRIBUIÇÃO de contrato a uma arrematação é feita EXCLUSIVAMENTE no módulo de Contratos
  // (Admin → detalhe do documento → "Atribuir a uma arrematação"). Aqui é só LEITURA.

  // Números da operação: avaliação (imóvel) + valor de mercado (relatório concluído).
  React.useEffect(() => {
    let vivo = true;
    (async () => {
      let avaliacao = null, valorMercado = null;
      if (imovelId) {
        try { const { data: im } = await supabase.from('imoveis_leilao_mascarado').select('valor_avaliacao').eq('id', imovelId).maybeSingle(); avaliacao = im?.valor_avaliacao ?? null; } catch { /* ignore */ }
        try {
          const { data: am } = await supabase.from('analises_mercado').select('result').eq('user_id', arr.user_id).eq('imovel_id', imovelId).eq('status', 'concluida').order('updated_at', { ascending: false }).limit(1);
          // `?? null` cobria o campo AUSENTE, mas não o ZERO: um mercadológico que concluiu
          // sem estimar valor virava "lucro = 0 − arrematação", ou seja, a tela mostrava um
          // prejuízo do tamanho do lance num imóvel que ninguém avaliou. Zero aqui é
          // desconhecido, e desconhecido se mostra como "—".
          valorMercado = Number(am?.[0]?.result?.valorMercado) > 0 ? Number(am[0].result.valorMercado) : null;
        } catch { /* ignore */ }
      }
      if (vivo) setNums({ avaliacao, valorMercado });
    })();
    return () => { vivo = false; };
  }, [imovelId, arr.user_id]);

  const entradas = lancs.filter(l => l.tipo === 'entrada').reduce((s, l) => s + Number(l.valor || 0), 0);
  const saidas = lancs.filter(l => l.tipo === 'saida').reduce((s, l) => s + Number(l.valor || 0), 0);
  const saldo = entradas - saidas;
  const arrematacao = Number(arr.valor_arrematacao) || null;
  const lucro = (nums.valorMercado != null && arrematacao != null) ? (nums.valorMercado - arrematacao) : null;
  const lucroPct = (lucro != null && arrematacao > 0) ? (lucro / arrematacao) * 100 : null;

  const addLanc = async () => {
    const valor = Number(String(novo.valor).replace(/\./g, '').replace(',', '.'));
    if (!valor || valor <= 0) return;
    setEnviandoLanc(true);
    try {
      // Comprovante opcional: sobe ANTES do lançamento (precisa do anexo_id pra vincular).
      // Falha no upload não perde o lançamento — só segue sem o comprovante e avisa.
      let anexoId = null;
      if (comprovanteFile) {
        try {
          const imId = await garantirAncora();
          const fd = new FormData();
          fd.append('file', comprovanteFile); fd.append('imovel_id', imId); fd.append('tipo', 'comprovante_pagamento');
          if (novo.descricao.trim()) fd.append('descricao', novo.descricao.trim());
          const { data: { session } } = await supabase.auth.getSession();
          const res = await fetch('/api/upload-anexo', { method: 'POST', headers: session?.access_token ? { Authorization: `Bearer ${session.access_token}` } : {}, body: fd });
          const d = await res.json().catch(() => ({}));
          if (res.ok && d.anexo_id) { anexoId = d.anexo_id; await carregarDocs(); }
          else alert(d.error || 'Comprovante não pôde ser anexado — o lançamento segue sem ele.');
        } catch (e) { console.error('[Arrematados] upload comprovante falhou:', e?.message || e); alert('Comprovante não pôde ser anexado — o lançamento segue sem ele.'); }
      }
      const { data: { user } } = await supabase.auth.getUser();
      const row = { arrematado_id: arr.id, user_id: user.id, tipo: novo.tipo, categoria: novo.categoria, descricao: novo.descricao.trim() || null, valor, data: novo.data || null, anexo_id: anexoId }; // padrao-ok: o form "Novo lançamento" inteiro fica oculto sob suporte (soLeitura = !!impersonate)
      const { data, error } = await supabase.from('arrematado_lancamentos').insert(row).select().single();
      if (!error && data) { setLancs(prev => [data, ...prev]); setNovo(n => ({ ...n, descricao: '', valor: '' })); setComprovanteFile(null); }
      else {
        // 19/10: antes a falha só deixava o formulário preenchido, sem dizer nada.
        console.error('[arrematados] insert do lançamento falhou:', error?.message || 'sem linha devolvida');
        alert(`Não foi possível salvar o lançamento — tente de novo.${error?.message ? `\n\n${error.message}` : ''}${anexoId ? '\n\nO comprovante já foi anexado aos documentos.' : ''}`);
      }
    } finally { setEnviandoLanc(false); }
  };
  const delLanc = async (id) => {
    // 19/08: delete sem `.select()` — RLS que filtra linhas devolve error:null com ZERO
    // apagadas, e a lista sumia da tela com o dado intacto no banco (mesma lição do delDoc
    // deste arquivo). Só remove da tela o que o banco PROVOU que apagou.
    const { data: apagados, error } = await supabase.from('arrematado_lancamentos').delete().eq('id', id).select('id');
    if (error || !apagados?.length) { alert('Não foi possível remover o lançamento.'); return; }
    setLancs(prev => prev.filter(l => l.id !== id));
  };

  // Garante o imóvel-âncora (cria sob demanda se o arrematado não veio da base).
  const garantirAncora = async () => {
    // `if (imovelId)` sozinho aceitava o `tsn_…` (truthy) e mandava esse id para o
    // /api/upload-anexo, que exige uuid → "imovel_id inválido" e nenhum documento anexável.
    // Id que não é uuid = âncora ainda não existe: cria.
    if (ehUuid(imovelId)) return imovelId;
    const { data: { session } } = await supabase.auth.getSession();
    const res = await fetch('/api/arrematado-ancora', {
      method: 'POST', headers: { 'Content-Type': 'application/json', ...(session?.access_token ? { Authorization: `Bearer ${session.access_token}` } : {}) },
      body: JSON.stringify({ arrematado_id: arr.id }),
    });
    const d = await res.json().catch(() => ({}));
    if (!res.ok || !d.imovel_id) throw new Error(d.error || 'Não foi possível preparar o anexo.');
    setImovelId(d.imovel_id);
    onChange?.({ ...arr, imovel_id: d.imovel_id });
    return d.imovel_id;
  };

  const uploadDoc = async (e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    // Formato: o servidor (upload-anexo → _tipo-arquivo) decide pelos BYTES e diz o motivo (02/10).
    if (file.size > 20 * 1024 * 1024) { alert('Arquivo acima de 20 MB.'); return; }
    setEnviando(true);
    try {
      const imId = await garantirAncora();
      const fd = new FormData();
      fd.append('file', file); fd.append('imovel_id', imId); fd.append('tipo', docTipo); fd.append('arrematado', 'true');
      if (docDescricao.trim()) fd.append('descricao', docDescricao.trim());
      const { data: { session } } = await supabase.auth.getSession();
      const res = await fetch('/api/upload-anexo', { method: 'POST', headers: session?.access_token ? { Authorization: `Bearer ${session.access_token}` } : {}, body: fd });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Falha no envio');
      setDocDescricao('');
      await carregarDocs();
      // A IA confere automaticamente se o anexo é desta arrematação (etiqueta na
      // lista); se for divergente, o cliente remove pela lixeira.
      if (data.anexo_id) { await validarAnexo(data.anexo_id); await carregarDocs(); }
    } catch (err) { alert(err.message || 'Erro ao enviar o documento.'); }
    finally { setEnviando(false); }
  };
  const abrirDoc = async (d) => {
    try {
      const { data: { session } } = await supabase.auth.getSession();
      const res = await fetch('/api/anexo-url', { method: 'POST', headers: { 'Content-Type': 'application/json', ...(session?.access_token ? { Authorization: `Bearer ${session.access_token}` } : {}) }, body: JSON.stringify({ anexo_id: d.id }) });
      const j = await res.json().catch(() => ({}));
      if (j.url) window.open(j.url, '_blank', 'noopener'); else alert(j.error || 'Não foi possível abrir o documento.');
    } catch { alert('Não foi possível abrir o documento.'); }
  };
  // Documento PESSOAL do cliente (lista da aba Registro) — mesmo caminho do DocsPessoaisPainel.
  const abrirDocPessoal = async (d) => {
    try {
      const r = await apiCall('/api/doc-pessoal?action=abrir', { method: 'POST', body: JSON.stringify({ doc_id: d.id }) });
      if (!r.ok) { const e = await r.json().catch(() => ({})); alert(e.error || `Não foi possível abrir o documento (erro ${r.status}).`); return; }
      const j = await r.json().catch(() => ({}));
      if (j.url) window.open(j.url, '_blank', 'noopener'); else alert(j.error || 'Não foi possível abrir o documento.');
    } catch (e) { console.error('[Arrematados] abrir doc pessoal:', e?.message || e); alert('Não foi possível abrir o documento.'); }
  };
  const delDoc = async (d) => {
    if (!confirm(`Remover "${d.nome}"? Use quando o anexo não tiver a ver com esta arrematação.`)) return;
    // `.select()` para saber o que REALMENTE saiu (10/08). RLS que filtra linhas NÃO é erro:
    // quando a política não alcança o usuário, o delete casa ZERO linhas e o supabase-js
    // devolve `error: null`. O código antigo lia isso como sucesso, tirava o item da lista e
    // o documento reaparecia no reload — a tela afirmava uma remoção que nunca houve. Agora a
    // prova é a linha devolvida, não a ausência de erro; se a política mudar de novo, a tela
    // avisa em vez de mentir.
    const { data, error } = await supabase.from('imovel_anexos').delete().eq('id', d.id).select('id');
    if (error) { alert('Não foi possível remover o documento.'); return; }
    if (!data || data.length === 0) {
      alert('Este documento não pôde ser removido por aqui. Documento de arrematação é prova e a guarda é nossa — peça a remoção ao suporte que a equipe executa.');
      return;
    }
    setDocs(prev => prev.filter(x => x.id !== d.id));
  };

  const inp = { width: '100%', padding: '9px 11px', border: '1px solid #e2e8f0', borderRadius: 9, fontSize: 13, boxSizing: 'border-box', outline: 'none', fontFamily: 'inherit' };
  const tab = (k, label, Icon) => (
    <button onClick={() => setAba(k)} style={{ flex: '0 0 auto', display: 'flex', alignItems: 'center', gap: 6, padding: '9px 14px', border: 'none', borderRadius: 10, background: aba === k ? '#0D63DB' : '#f1f5f9', color: aba === k ? 'white' : '#64748b', fontWeight: 700, fontSize: 13, cursor: 'pointer', whiteSpace: 'nowrap' }}>
      <Icon size={15} /> {label}{k === 'documentos' && docs.length ? ` (${docs.length})` : ''}
    </button>
  );

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16, paddingBottom: 72 /* folga para o "Voltar" flutuante não tapar o fim da lista */ }}>
      {/* Cabeçalho: voltar + título + números da operação */}
      <div>
        <button onClick={onBack} style={{ display: 'inline-flex', alignItems: 'center', gap: 5, background: 'white', border: '1px solid #e2e8f0', borderRadius: 10, padding: '7px 12px', fontSize: 13, fontWeight: 700, color: '#334155', cursor: 'pointer', marginBottom: 12 }}>
          <ChevronLeft size={16} /> Voltar
        </button>
        <div style={{ fontSize: 20, fontWeight: 900, color: '#111' }}>{arr.titulo || 'Imóvel arrematado'}</div>
        <div style={{ fontSize: 13, color: '#64748b' }}>{[arr.cidade, arr.estado].filter(Boolean).join(', ')}</div>
      </div>

      <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
        <StatOp label="Avaliação" valor={nums.avaliacao} />
        <StatOp label="Valor de mercado" valor={nums.valorMercado} cor="#0d9488" sub={nums.valorMercado == null ? 'gere o relatório' : null} />
        <StatOp label="Arrematação" valor={arrematacao} cor="#0D63DB" />
        <StatOp label="ROE × mercado" valor={lucro} cor={lucro == null ? null : (lucro >= 0 ? '#15803d' : '#dc2626')} sub={lucroPct == null ? null : `${lucroPct >= 0 ? '+' : ''}${lucroPct.toFixed(0)}% sobre a arrematação`} />
      </div>

      {/* SITUAÇÃO DA OPERAÇÃO (19/12): posse e registro do caso de assessoria, a mesma régua da equipe. */}
      <EtapasImovel caso={caso} />

      {/* PAGAMENTO (29/09, pedido do dono): data da arrematação + cronograma + lembrete de vencimento. */}
      <PagamentoArremate arr={arr} podeEditar={ehEquipe || !soLeitura} ehEquipe={ehEquipe}
        cardStyle={{ background: 'white', border: '1px solid #e2e8f0', borderRadius: 16, padding: 18 }} />

      {/* ANDAMENTO DO PROCESSO (24/09, pedido do dono): equipe consulta o CNJ (leilão judicial) e
          registra etapas com comentário; o assessorado dono deste arremate acompanha em leitura. */}
      <AndamentoProcessoCaso arrematadoId={arr.id} imovelId={arr.imovel_id || imovelId} podeEditar={ehEquipe}
        cardStyle={{ background: 'white', border: '1px solid #e2e8f0', borderRadius: 16, padding: 18 }} />

      {/* Revenda — captura a venda real (vira amostra do Índice BidPro + gabarito de precisão) */}
      <div style={{ background: '#f0fdf4', border: '1px solid #bbf7d0', borderRadius: 12, padding: '12px 16px' }}>
        {revenda.ok ? (
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13, color: '#065f46', fontWeight: 700, flexWrap: 'wrap' }}>
            <TrendingUp size={15} />
            {(arr.destino || 'venda') === 'uso_proprio' ? 'Destino registrado: uso próprio.'
              : (arr.destino || 'venda') === 'locacao' ? `Locação registrada${arr.aluguel_valor ? ` — aluguel de R$ ${Number(arr.aluguel_valor).toLocaleString('pt-BR')}/mês` : ''}. Entra como amostra de aluguel no Índice BidPro.`
              : 'Revenda registrada — obrigado! Isso entra como amostra de mercado e melhora o Índice BidPro da região.'}
            <button onClick={() => setRevenda(r => ({ ...r, ok: false, open: true, destino: arr.destino || 'venda' }))} style={{ marginLeft: 'auto', background: 'none', border: 'none', color: '#047857', fontSize: 12, fontWeight: 700, cursor: 'pointer', textDecoration: 'underline' }}>Alterar</button>
          </div>
        ) : !revenda.open ? (
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
            <div style={{ fontSize: 13, color: '#334155' }}><strong>Qual o destino deste imóvel?</strong> Venda, locação ou uso próprio — venda e aluguel viram referência real de mercado (não é o valor do arremate).</div>
            <button onClick={() => setRevenda(r => ({ ...r, open: true }))} style={{ marginLeft: 'auto', background: '#059669', color: 'white', border: 'none', borderRadius: 10, padding: '8px 14px', fontWeight: 700, fontSize: 13, cursor: 'pointer', whiteSpace: 'nowrap' }}>Registrar destino</button>
          </div>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            <div style={{ fontSize: 13, fontWeight: 800, color: '#065f46' }}>Destino do imóvel</div>
            <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
              {[['venda', 'Vendi'], ['locacao', 'Aluguei'], ['uso_proprio', 'Uso próprio']].map(([k, rot]) => (
                <button key={k} onClick={() => setRevenda(r => ({ ...r, destino: k, erro: '' }))}
                  style={{ padding: '7px 14px', borderRadius: 20, fontSize: 13, fontWeight: 700, cursor: 'pointer',
                    border: `1.5px solid ${revenda.destino === k ? '#059669' : '#a7f3d0'}`, background: revenda.destino === k ? '#059669' : 'white', color: revenda.destino === k ? 'white' : '#065f46' }}>{rot}</button>
              ))}
            </div>
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
              {revenda.destino !== 'uso_proprio' && (
                <input value={revenda.valor} onChange={e => setRevenda(r => ({ ...r, valor: e.target.value, erro: '' }))}
                  placeholder={revenda.destino === 'locacao' ? 'Aluguel mensal (ex: 2500)' : 'Valor da venda (ex: 320000)'} inputMode="numeric"
                  style={{ flex: 1, minWidth: 160, padding: '9px 12px', border: '1.5px solid #a7f3d0', borderRadius: 8, fontSize: 13, boxSizing: 'border-box' }} />
              )}
              <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12, color: '#065f46' }}>
                {revenda.destino === 'venda' ? 'Mês da venda' : revenda.destino === 'locacao' ? 'Início da locação' : 'Desde'}
                <input type="month" value={revenda.mes} onChange={e => setRevenda(r => ({ ...r, mes: e.target.value, erro: '' }))}
                  style={{ padding: '9px 12px', border: '1.5px solid #a7f3d0', borderRadius: 8, fontSize: 13, boxSizing: 'border-box' }} />
              </label>
            </div>
            {revenda.erro && <div style={{ fontSize: 12, color: '#dc2626', fontWeight: 600 }}>{revenda.erro}</div>}
            <div style={{ display: 'flex', gap: 8 }}>
              <button onClick={enviarRevenda} disabled={revenda.enviando} style={{ background: '#059669', color: 'white', border: 'none', borderRadius: 8, padding: '8px 16px', fontWeight: 700, fontSize: 13, cursor: revenda.enviando ? 'default' : 'pointer' }}>{revenda.enviando ? 'Enviando…' : 'Salvar'}</button>
              <button onClick={() => setRevenda(r => ({ ...r, open: false, erro: '', ok: !!(arr.revenda_valor || arr.destino) }))} style={{ background: 'white', color: '#334155', border: '1px solid #e2e8f0', borderRadius: 8, padding: '8px 16px', fontWeight: 700, fontSize: 13, cursor: 'pointer' }}>Cancelar</button>
            </div>
            {revenda.destino !== 'uso_proprio' && <div style={{ fontSize: 10.5, color: '#047857', lineHeight: 1.5 }}>Usamos o valor {revenda.destino === 'locacao' ? 'do aluguel' : 'da venda'} (com a data) como amostra real de mercado e para calibrar as próximas estimativas. O preço do <strong>arremate</strong> não entra no Índice.</div>}
          </div>
        )}
      </div>

      <div style={{ background: 'white', borderRadius: 16, border: '1px solid #e2e8f0' }}>
        {/* 17/12 (dono, print do iPhone): as 3 abas não cabiam lado a lado e o #root corta o que vaza
            (overflow-x: clip) — "Registro" aparecia como "Regist". Linha rolável, sem quebrar o rótulo. */}
        <div style={{ display: 'flex', gap: 8, padding: '14px clamp(12px, 4vw, 20px) 2px', overflowX: 'auto', WebkitOverflowScrolling: 'touch', scrollbarWidth: 'none' }}>
          {tab('lancamentos', 'Lançamentos', DollarSign)}
          {tab('documentos', 'Documentos', FileText)}
          {/* REGISTRO DO IMÓVEL (07/10, pedido do dono: conduzir o registro na tela do arremate).
              O mesmo componente do caso e do Admin — quem resolve o vínculo (arrematação formal
              ou o próprio arremate) é o servidor, em /api/servicos-cartorio. */}
          {tab('registro', 'Registro', Landmark)}
        </div>

        <div style={{ padding: 'clamp(12px, 4vw, 20px)' }}>
          {aba === 'lancamentos' && (
            <>
              <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', marginBottom: 16 }}>
                {[{ l: 'Entradas', v: entradas, c: '#059669' }, { l: 'Saídas', v: saidas, c: '#dc2626' }, { l: 'Saldo', v: saldo, c: saldo >= 0 ? '#0D63DB' : '#dc2626' }].map(m => (
                  <div key={m.l} style={{ flex: 1, minWidth: 120, background: '#f8fafc', borderRadius: 10, padding: '10px 14px' }}>
                    <div style={{ fontSize: 11, fontWeight: 700, color: '#64748b' }}>{m.l}</div>
                    <div style={{ fontSize: 17, fontWeight: 900, color: m.c }}>{brl(m.v)}</div>
                  </div>
                ))}
              </div>
              {!soLeitura && (
              <div style={{ background: '#f8fafc', border: '1px solid #e2e8f0', borderRadius: 12, padding: 14, marginBottom: 16 }}>
                <div style={{ fontSize: 11, fontWeight: 800, color: '#475569', textTransform: 'uppercase', marginBottom: 10 }}>Novo lançamento</div>
                <div style={{ display: 'flex', gap: 8, marginBottom: 8 }}>
                  <button onClick={() => setNovo(n => ({ ...n, tipo: 'entrada' }))} style={{ flex: 1, padding: '8px', borderRadius: 8, border: `1px solid ${novo.tipo === 'entrada' ? '#059669' : '#e2e8f0'}`, background: novo.tipo === 'entrada' ? '#ecfdf5' : 'white', color: novo.tipo === 'entrada' ? '#059669' : '#64748b', fontWeight: 700, fontSize: 12.5, cursor: 'pointer' }}>Entrada</button>
                  <button onClick={() => setNovo(n => ({ ...n, tipo: 'saida' }))} style={{ flex: 1, padding: '8px', borderRadius: 8, border: `1px solid ${novo.tipo === 'saida' ? '#dc2626' : '#e2e8f0'}`, background: novo.tipo === 'saida' ? '#fef2f2' : 'white', color: novo.tipo === 'saida' ? '#dc2626' : '#64748b', fontWeight: 700, fontSize: 12.5, cursor: 'pointer' }}>Saída</button>
                </div>
                <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1fr) minmax(0, 1fr)', gap: 8, marginBottom: 8 }}>
                  <select value={novo.categoria} onChange={e => setNovo(n => ({ ...n, categoria: e.target.value }))} style={inp}>
                    {CATEGORIAS.map(c => <option key={c} value={c}>{c}</option>)}
                  </select>
                  <input type="date" value={novo.data} onChange={e => setNovo(n => ({ ...n, data: e.target.value }))} style={inp} />
                </div>
                <input placeholder="Descrição (opcional)" value={novo.descricao} onChange={e => setNovo(n => ({ ...n, descricao: e.target.value }))} style={{ ...inp, marginBottom: 8 }} />
                <div style={{ display: 'flex', gap: 8, alignItems: 'center', marginBottom: 8, flexWrap: 'wrap' }}>
                  <label style={{ display: 'flex', alignItems: 'center', gap: 6, padding: '8px 12px', border: '1.5px dashed #cbd5e1', borderRadius: 9, cursor: 'pointer', color: comprovanteFile ? '#059669' : '#64748b', fontWeight: 600, fontSize: 12.5 }}>
                    <Paperclip size={14} /> {comprovanteFile ? comprovanteFile.name : 'Comprovante (opcional)'}
                    <input type="file" accept={ACEITA_DOCUMENTO} onChange={e => setComprovanteFile(e.target.files?.[0] || null)} style={{ display: 'none' }} />
                  </label>
                  {comprovanteFile && <button onClick={() => setComprovanteFile(null)} style={{ background: 'none', border: 'none', color: '#cbd5e1', cursor: 'pointer' }}><X size={14} /></button>}
                </div>
                <div style={{ display: 'flex', gap: 8 }}>
                  <input placeholder="Valor (R$)" inputMode="decimal" value={novo.valor} onChange={e => setNovo(n => ({ ...n, valor: e.target.value }))} style={{ ...inp, flex: 1 }} />
                  <button onClick={addLanc} disabled={enviandoLanc} style={{ padding: '9px 18px', background: '#0D63DB', color: 'white', border: 'none', borderRadius: 9, fontWeight: 700, fontSize: 13, cursor: enviandoLanc ? 'default' : 'pointer', opacity: enviandoLanc ? 0.7 : 1 }}>
                    {enviandoLanc ? <Loader2 size={14} style={{ animation: 'spin 1s linear infinite', verticalAlign: 'middle' }} /> : 'Adicionar'}
                  </button>
                </div>
              </div>
              )}
              {loading ? <div style={{ color: '#94a3b8', fontSize: 13 }}>Carregando…</div> : lancsErro && lancs.length === 0 ? (
                <div style={{ color: '#b91c1c', fontSize: 13, textAlign: 'center', padding: '10px 0' }}>Não consegui carregar os lançamentos agora — o saldo acima pode estar incompleto. <button type="button" onClick={carregarLancs} style={{ background: 'none', border: 'none', color: '#0D63DB', fontWeight: 700, cursor: 'pointer', padding: 0 }}>Tentar de novo</button></div>
              ) : lancs.length === 0 ? (
                <div style={{ color: '#94a3b8', fontSize: 13, textAlign: 'center', padding: '10px 0' }}>Nenhum lançamento ainda.</div>
              ) : (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                  {lancs.map(l => (
                    <div key={l.id} style={{ display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: 10, padding: '9px 12px', border: '1px solid #f1f5f9', borderRadius: 10 }}>
                      {l.tipo === 'entrada' ? <ArrowUpCircle size={18} color="#059669" /> : <ArrowDownCircle size={18} color="#dc2626" />}
                      <div style={{ flex: '1 1 150px', minWidth: 0, overflowWrap: 'anywhere' }}>
                        <div style={{ fontSize: 13, fontWeight: 700, color: '#111' }}>{l.categoria}{l.descricao ? <span style={{ fontWeight: 400, color: '#64748b' }}> · {l.descricao}</span> : ''}</div>
                        <div style={{ fontSize: 11, color: '#94a3b8' }}>{l.data ? new Date(l.data + 'T12:00:00').toLocaleDateString('pt-BR') : ''}</div>
                      </div>
                      {/* Valor e botões juntos: no celular descem de linha em vez de espremer a descrição. */}
                      <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginLeft: 'auto' }}>
                        <div style={{ fontSize: 14, fontWeight: 800, color: l.tipo === 'entrada' ? '#059669' : '#dc2626' }}>{l.tipo === 'entrada' ? '+' : '−'} {brl(l.valor)}</div>
                        {l.anexo_id && <button onClick={() => abrirDoc({ id: l.anexo_id })} title="Ver comprovante" style={{ background: 'none', border: 'none', color: '#0D63DB', cursor: 'pointer' }}><Paperclip size={15} /></button>}
                        {!soLeitura && <button onClick={() => delLanc(l.id)} style={{ background: 'none', border: 'none', color: '#cbd5e1', cursor: 'pointer' }}><Trash2 size={15} /></button>}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </>
          )}

          {aba === 'registro' && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
              {/* 10/12 (dono): a aba Registro seleciona os documentos que vão ao cartório digital
                  (ONR) e mostra se a matrícula está atualizada. Só a equipe vê; o cliente segue
                  vendo o andamento e as cobranças do serviço de cartório. */}
              {ehEquipe && (
                <>
                  {/* Arremate lançado à mão não tem imóvel do acervo: a matrícula vem do próprio arremate. */}
                  <MatriculaLeitura imovelId={ehUuid(imovelId) ? imovelId : null} arrematadoId={arr.id} onMudou={carregarDocs} />
                  <RegistroChecklist docs={docs} uid={arr.user_id} arr={arr} onProtocolado={carregarDocs} onAbrirDoc={abrirDoc} onAbrirDocPessoal={abrirDocPessoal} />
                  <CartorioCobrancas arr={arr} />
                  <ItbiPrefeitura cidade={arr.cidade} uf={arr.estado} valorArrematacao={arr.valor_arrematacao} />
                </>
              )}
              <ServicosCartorio arrematadoId={arr.id} ehEquipe={ehEquipe} ehAdmin={ehEquipe && !soLeitura} />
            </div>
          )}

          {aba === 'documentos' && (
            <>
              {!permitirAnexo ? (
                <div style={{ fontSize: 12, color: '#9a3412', background: '#fff7ed', border: '1px solid #fed7aa', borderRadius: 10, padding: '9px 12px', marginBottom: 12, fontWeight: 600 }}>
                  👁 Modo suporte — somente visualização dos documentos do assinante.
                </div>
              ) : (
                <>
                  {soLeitura && (
                    <div style={{ fontSize: 12, color: '#5b21b6', background: '#f5f3ff', border: '1px solid #ddd6fe', borderRadius: 10, padding: '9px 12px', marginBottom: 10, fontWeight: 600 }}>
                      🛟 Modo suporte — você está anexando documentos em nome do assinante.
                    </div>
                  )}
                  <div style={{ fontSize: 12, color: '#64748b', marginBottom: 8, lineHeight: 1.5 }}>
                    {/* A instrução dizia "remova pelo ícone de lixeira" — mas a policy de DELETE
                        do dono foi revogada em 07/08 (documento de arremate é prova; a guarda é
                        obrigação nossa). A tela mandava fazer o que o banco não permite. */}
                    Selecione o tipo e anexe o PDF (auto de arrematação, carta, escritura, matrícula registrada…). Os documentos ficam <b>permanentes</b> e alimentam a IA. Ao anexar, a IA <b>confere automaticamente</b> se o documento é desta arrematação — se sinalizar que <b>não é</b>, {podeRemover ? <>remova pelo ícone de lixeira.</> : <>peça a remoção ao suporte: a guarda do documento é nossa e quem executa é a equipe.</>}
                  </div>
                  <div style={{ display: 'flex', gap: 8, marginBottom: 8, flexWrap: 'wrap' }}>
                    <select value={docTipo} onChange={e => setDocTipo(e.target.value)} style={{ ...inp, flex: 1, minWidth: 200 }}>
                      {DOC_TIPOS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
                    </select>
                    <label style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 8, padding: '9px 16px', border: '1.5px dashed #cbd5e1', borderRadius: 10, cursor: enviando ? 'default' : 'pointer', color: '#0D63DB', fontWeight: 700, fontSize: 13, whiteSpace: 'nowrap' }}>
                      {enviando ? <><Loader2 size={16} style={{ animation: 'spin 1s linear infinite' }} /> Enviando…</> : <><UploadCloud size={16} /> Anexar PDF</>}
                      <input type="file" accept={ACEITA_DOCUMENTO} onChange={uploadDoc} disabled={enviando} style={{ display: 'none' }} />
                    </label>
                  </div>
                  <input placeholder="Descrição (opcional) — ex.: comprovante do sinal, taxa do leiloeiro" value={docDescricao} onChange={e => setDocDescricao(e.target.value)} maxLength={300} style={{ ...inp, width: '100%', boxSizing: 'border-box', marginBottom: 14 }} />
                </>
              )}
              {docsLoading ? (
                <div style={{ color: '#94a3b8', fontSize: 13, textAlign: 'center', padding: '10px 0' }}>Carregando documentos…</div>
              ) : docsErro && docs.length === 0 ? (
                <div style={{ color: '#b91c1c', fontSize: 13, textAlign: 'center', padding: '10px 0' }}>Não consegui carregar os documentos agora. <button type="button" onClick={carregarDocs} style={{ background: 'none', border: 'none', color: '#0D63DB', fontWeight: 700, cursor: 'pointer', padding: 0 }}>Tentar de novo</button></div>
              ) : docs.length === 0 ? (
                <div style={{ color: '#94a3b8', fontSize: 13, textAlign: 'center', padding: '10px 0' }}>{soLeitura ? 'O assinante ainda não anexou documentos.' : 'Nenhum documento anexado. Guarde aqui o auto/carta de arrematação, contrato do banco, escritura, matrícula registrada, edital.'}</div>
              ) : (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                  {docs.map(d => (
                    <div key={d.id} style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '9px 12px', border: `1px solid ${d.validacao?.status === 'divergente' ? '#fecaca' : '#f1f5f9'}`, background: d.validacao?.status === 'divergente' ? '#fef2f2' : 'white', borderRadius: 10 }}>
                      <FileText size={17} color="#1e3a8a" />
                      <div style={{ flex: 1, minWidth: 0 }}>
                        <button onClick={() => abrirDoc(d)} style={{ background: 'none', border: 'none', padding: 0, textAlign: 'left', fontSize: 13, fontWeight: 700, color: '#1e3a8a', cursor: 'pointer', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', display: 'block', width: '100%' }}>{d.nome}</button>
                        {d.descricao && <div style={{ fontSize: 11.5, color: '#64748b', overflow: 'hidden', textOverflow: 'ellipsis' }}>{d.descricao}</div>}
                        <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                          {d.tipo && d.tipo !== 'outro' && <span style={{ fontSize: 10.5, color: '#7c3aed', fontWeight: 700 }}>{DOC_TIPO_LABEL[d.tipo] || d.tipo}</span>}
                          {d.validacao?.status === 'coerente' && <span style={{ fontSize: 10, fontWeight: 700, color: '#15803d', background: '#dcfce7', padding: '1px 7px', borderRadius: 20 }}>✓ confere</span>}
                          {d.validacao?.status === 'divergente' && <span title={d.validacao?.motivo || ''} style={{ fontSize: 10, fontWeight: 700, color: '#b91c1c', background: '#fee2e2', padding: '1px 7px', borderRadius: 20 }}>⚠️ não parece desta arrematação</span>}
                          {d.validacao?.status === 'indeterminado' && <span style={{ fontSize: 10, fontWeight: 700, color: '#92400e', background: '#fef3c7', padding: '1px 7px', borderRadius: 20 }}>? indeterminado</span>}
                        </div>
                        {anexadoEm(d.criado_em) && <div style={{ fontSize: 11, color: '#64748b' }}>{anexadoEm(d.criado_em)}</div>}
                      </div>
                      <button onClick={() => abrirDoc(d)} title="Abrir" style={{ background: 'none', border: 'none', color: '#0D63DB', cursor: 'pointer' }}><ExternalLink size={15} /></button>
                      {podeRemover && <button onClick={() => delDoc(d)} title="Remover" style={{ background: 'none', border: 'none', color: '#cbd5e1', cursor: 'pointer' }}><Trash2 size={15} /></button>}
                    </div>
                  ))}
                </div>
              )}

              {/* CONTRATOS VINCULADOS a esta arrematação (o documento assinado aparece aqui). */}
              <div style={{ marginTop: 20, paddingTop: 16, borderTop: '1px solid #f1f5f9' }}>
                <div style={{ fontSize: 12, fontWeight: 800, color: '#64748b', textTransform: 'uppercase', letterSpacing: 0.5, marginBottom: 10 }}>Contratos vinculados</div>
                {/* `[]` inicial diz "vazio confirmado" antes de o servidor responder: por um instante a
    tela afirma que não há nada e depois se corrige sozinha — o "pisca" que o dono relatou.
    Enquanto carrega, a resposta honesta é NÃO AFIRMAR. (13/08) */}
                {loading ? (
                  <div style={{ color: '#cbd5e1', fontSize: 13 }}>Carregando…</div>
                ) : contratosVinc.length === 0 ? (
                  <div style={{ color: '#94a3b8', fontSize: 13 }}>Nenhum contrato vinculado a esta arrematação.</div>
                ) : (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                    {contratosVinc.map(c => (
                      <div key={c.id} style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '9px 12px', border: '1px solid #f1f5f9', borderRadius: 10, background: 'white' }}>
                        <FileText size={17} color="#1e3a8a" />
                        <div style={{ flex: 1, minWidth: 0 }}>
                          <div style={{ fontSize: 13, fontWeight: 700, color: '#1e3a8a', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{c.titulo || 'Contrato'}</div>
                          <span style={{ fontSize: 10.5, fontWeight: 700, color: c.status === 'assinado' ? '#15803d' : '#b45309' }}>
                            {c.status === 'assinado' ? `✓ Assinado${c.assinado_em ? ' em ' + new Date(c.assinado_em).toLocaleDateString('pt-BR') : ''}` : 'Aguardando assinatura'}
                          </span>
                        </div>
                        {/* Mesma aba (01/10): em aba nova o "Voltar" do documento não tinha para onde voltar. */}
                        <a href={`#/c/${c.token}`} title={c.status === 'assinado' ? 'Ver documento assinado' : 'Abrir documento'} style={{ color: '#0D63DB', display: 'flex' }}><ExternalLink size={15} /></a>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </>
          )}

        </div>
      </div>
    </div>
  );
}

// ─────────────────────────────────────────────────────────────────────────────
// Documentos pessoais do cliente (RG/CPF/comprovante/certidão) — 22/09, movido pra fora do
// Detalhe de um arremate específico: "eles servem para qualquer arrematação e não somente a
// que esta em andamento" (pedido do dono). Abre por `uid` (o cliente sendo visto na lista),
// não por `arr.user_id` de um arremate — mesma fonte (usuario_docs via /api/doc-pessoal),
// só que agora é UM painel só, independente de qual arremate está selecionado.
// ─────────────────────────────────────────────────────────────────────────────
function DocsPessoaisPainel({ uid, onClose }) {
  const [docsPessoais, setDocsPessoais] = React.useState([]);
  const [docsPessoaisLoading, setDocsPessoaisLoading] = React.useState(true);
  const [pessoalTipo, setPessoalTipo] = React.useState('pessoal_rg_cnh');
  const [pessoalDescricao, setPessoalDescricao] = React.useState('');
  const [enviandoPessoal, setEnviandoPessoal] = React.useState(false);
  const inp = { width: '100%', padding: '9px 11px', border: '1px solid #e2e8f0', borderRadius: 9, fontSize: 13, boxSizing: 'border-box', outline: 'none', fontFamily: 'inherit' };

  const carregarDocsPessoais = React.useCallback(async () => {
    if (!uid) { setDocsPessoais([]); setDocsPessoaisLoading(false); return; }
    setDocsPessoaisLoading(true);
    try {
      const { data: { session } } = await supabase.auth.getSession();
      const res = await fetch(`/api/doc-pessoal?user_id=${uid}`, {
        headers: session?.access_token ? { Authorization: `Bearer ${session.access_token}` } : {},
      });
      const d = await res.json().catch(() => ({}));
      setDocsPessoais(res.ok && Array.isArray(d.docs) ? d.docs : []);
    } catch (e) { console.error('[Arrematados] carregar docs pessoais:', e?.message || e); setDocsPessoais([]); }
    setDocsPessoaisLoading(false);
  }, [uid]);
  React.useEffect(() => { carregarDocsPessoais(); }, [carregarDocsPessoais]);

  const uploadDocPessoal = async (e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (file.size > 20 * 1024 * 1024) { alert('Arquivo acima de 20 MB.'); return; }
    setEnviandoPessoal(true);
    try {
      const fd = new FormData();
      fd.append('file', file); fd.append('user_id', uid); fd.append('tipo', pessoalTipo);
      if (pessoalDescricao.trim()) fd.append('descricao', pessoalDescricao.trim());
      const { data: { session } } = await supabase.auth.getSession();
      const res = await fetch('/api/doc-pessoal', { method: 'POST', headers: session?.access_token ? { Authorization: `Bearer ${session.access_token}` } : {}, body: fd });
      const d = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(d.error || 'Falha no envio');
      setPessoalDescricao('');
      await carregarDocsPessoais();
    } catch (err) { alert(err.message || 'Erro ao enviar o documento.'); }
    finally { setEnviandoPessoal(false); }
  };
  const abrirDocPessoal = async (d) => {
    try {
      const { data: { session } } = await supabase.auth.getSession();
      const res = await fetch('/api/doc-pessoal?action=abrir', { method: 'POST', headers: { 'Content-Type': 'application/json', ...(session?.access_token ? { Authorization: `Bearer ${session.access_token}` } : {}) }, body: JSON.stringify({ doc_id: d.id }) });
      const j = await res.json().catch(() => ({}));
      if (j.url) window.open(j.url, '_blank', 'noopener'); else alert(j.error || 'Não foi possível abrir o documento.');
    } catch (e) { console.error('[Arrematados] abrir doc pessoal:', e?.message || e); alert('Não foi possível abrir o documento.'); }
  };
  const delDocPessoal = async (d) => {
    if (!confirm(`Remover "${d.nome}"?`)) return;
    try {
      const { data: { session } } = await supabase.auth.getSession();
      const res = await fetch(`/api/doc-pessoal?doc_id=${d.id}`, { method: 'DELETE', headers: session?.access_token ? { Authorization: `Bearer ${session.access_token}` } : {} });
      const j = await res.json().catch(() => ({}));
      if (!res.ok) { alert(j.error || 'Não foi possível remover o documento.'); return; }
      setDocsPessoais(prev => prev.filter(x => x.id !== d.id));
    } catch (e) { console.error('[Arrematados] remover doc pessoal:', e?.message || e); alert('Não foi possível remover o documento.'); }
  };

  return (
    <div onClick={e => e.target === e.currentTarget && onClose()} style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.55)', zIndex: 9999, display: 'flex', alignItems: 'flex-start', justifyContent: 'center', padding: '5vh 16px', overflowY: 'auto' }}>
      <div style={{ background: 'white', borderRadius: 16, width: '100%', maxWidth: 520, padding: 22 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 }}>
          <h3 style={{ margin: 0, fontWeight: 900, fontSize: 18, color: '#111', display: 'flex', alignItems: 'center', gap: 8 }}><User size={18} color="#7c3aed" /> Documentos pessoais</h3>
          <button onClick={onClose} style={{ background: 'none', border: 'none', cursor: 'pointer', color: '#94a3b8' }}><X size={20} /></button>
        </div>
        <div style={{ fontSize: 12, color: '#64748b', marginBottom: 12, lineHeight: 1.5 }}>
          RG, CPF, comprovante de residência, certidão… valem para QUALQUER arrematação deste cliente, não só a que estiver em andamento. Usados na análise jurídica e no registro do imóvel. Visível só para a equipe.
        </div>
        <div style={{ display: 'flex', gap: 8, marginBottom: 8, flexWrap: 'wrap' }}>
          <select value={pessoalTipo} onChange={e => setPessoalTipo(e.target.value)} style={{ ...inp, flex: 1, minWidth: 200 }}>
            {DOC_PESSOAL_TIPOS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
          </select>
          <label style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 8, padding: '9px 16px', border: '1.5px dashed #cbd5e1', borderRadius: 10, cursor: enviandoPessoal ? 'default' : 'pointer', color: '#0D63DB', fontWeight: 700, fontSize: 13, whiteSpace: 'nowrap' }}>
            {enviandoPessoal ? <><Loader2 size={16} style={{ animation: 'spin 1s linear infinite' }} /> Enviando…</> : <><UploadCloud size={16} /> Anexar PDF/foto</>}
            <input type="file" accept={ACEITA_DOCUMENTO} onChange={uploadDocPessoal} disabled={enviandoPessoal} style={{ display: 'none' }} />
          </label>
        </div>
        <input placeholder="Descrição (opcional)" value={pessoalDescricao} onChange={e => setPessoalDescricao(e.target.value)} maxLength={300} style={{ ...inp, width: '100%', boxSizing: 'border-box', marginBottom: 14 }} />

        {docsPessoaisLoading ? (
          <div style={{ color: '#94a3b8', fontSize: 13, textAlign: 'center', padding: '10px 0' }}>Carregando…</div>
        ) : docsPessoais.length === 0 ? (
          <div style={{ color: '#94a3b8', fontSize: 13, textAlign: 'center', padding: '10px 0' }}>Nenhum documento pessoal anexado ainda.</div>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
            {docsPessoais.map(d => (
              <div key={d.id} style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '9px 12px', border: '1px solid #f1f5f9', borderRadius: 10 }}>
                <User size={17} color="#7c3aed" />
                <div style={{ flex: 1, minWidth: 0 }}>
                  <button onClick={() => abrirDocPessoal(d)} style={{ background: 'none', border: 'none', padding: 0, textAlign: 'left', fontSize: 13, fontWeight: 700, color: '#1e3a8a', cursor: 'pointer', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', display: 'block', width: '100%' }}>{d.nome}</button>
                  {d.descricao && <div style={{ fontSize: 11.5, color: '#64748b', overflow: 'hidden', textOverflow: 'ellipsis' }}>{d.descricao}</div>}
                  {d.tipo && <span style={{ fontSize: 10.5, color: '#7c3aed', fontWeight: 700 }}>{DOC_PESSOAL_LABEL[d.tipo] || d.tipo}</span>}
                  {anexadoEm(d.criado_em) && <div style={{ fontSize: 11, color: '#64748b' }}>{anexadoEm(d.criado_em)}</div>}
                </div>
                <button onClick={() => abrirDocPessoal(d)} title="Abrir" style={{ background: 'none', border: 'none', color: '#0D63DB', cursor: 'pointer' }}><ExternalLink size={15} /></button>
                <button onClick={() => delDocPessoal(d)} title="Remover" style={{ background: 'none', border: 'none', color: '#cbd5e1', cursor: 'pointer' }}><Trash2 size={15} /></button>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

// ─────────────────────────────────────────────────────────────────────────────
// Modal "Registrar arrematação"
// ─────────────────────────────────────────────────────────────────────────────
function NovoArrematado({ onClose, onCriar, sugestoes, inicial }) {
  const [form, setForm] = React.useState({
    titulo: inicial?.titulo || '', cidade: inicial?.cidade || '', estado: inicial?.estado || '',
    valor: inicial?.valor ? String(inicial.valor) : '', data: new Date().toISOString().slice(0, 10),
    imovel_id: inicial?.imovelId || null, imovel: inicial?.imovel || null,
    modalidade: inicial?.modalidade || 'extrajudicial', numero_processo: '',
  });
  const [salvando, setSalvando] = React.useState(false);
  const inp = { width: '100%', padding: '10px 12px', border: '1px solid #e2e8f0', borderRadius: 10, fontSize: 14, boxSizing: 'border-box', outline: 'none', fontFamily: 'inherit' };

  const escolher = (s) => setForm(f => ({ ...f, titulo: s.titulo || '', cidade: s.cidade || '', estado: s.estado || '', imovel_id: s.imovelId || null, imovel: s.imovel || null, modalidade: s.imovel?.modalidade || f.modalidade }));

  const salvar = async () => {
    if (!form.titulo.trim()) return;
    setSalvando(true);
    const valor = Number(String(form.valor).replace(/\./g, '').replace(',', '.')) || null;
    // modalidade e nº do processo viajam no jsonb `imovel` (a tabela não tem colunas
    // próprias) — o imóvel-âncora e o corpus os leem de lá.
    await onCriar({
      titulo: form.titulo.trim(), cidade: form.cidade.trim() || null, estado: form.estado.trim() || null,
      valor_arrematacao: valor, data_arrematacao: form.data || null, imovel_id: form.imovel_id,
      imovel: { ...(form.imovel || {}), modalidade: form.modalidade, numero_processo: form.numero_processo.trim() || null },
    });
    setSalvando(false);
  };

  return (
    <div onClick={e => e.target === e.currentTarget && onClose()} style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.55)', zIndex: 9999, display: 'flex', alignItems: 'flex-start', justifyContent: 'center', padding: '5vh 16px', overflowY: 'auto' }}>
      <div style={{ background: 'white', borderRadius: 16, width: '100%', maxWidth: 500, padding: 22 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 16 }}>
          <h3 style={{ margin: 0, fontWeight: 900, fontSize: 18, color: '#111' }}>Registrar arrematação</h3>
          <button onClick={onClose} style={{ background: 'none', border: 'none', cursor: 'pointer', color: '#94a3b8' }}><X size={20} /></button>
        </div>
        {sugestoes.length > 0 && (
          <div style={{ marginBottom: 14 }}>
            <div style={{ fontSize: 11, fontWeight: 800, color: '#475569', textTransform: 'uppercase', marginBottom: 6 }}>Das suas análises</div>
            <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
              {sugestoes.slice(0, 8).map(s => (
                <button key={s.imovelId} onClick={() => escolher(s)} style={{ padding: '6px 10px', borderRadius: 8, border: `1px solid ${form.imovel_id === s.imovelId ? '#0D63DB' : '#e2e8f0'}`, background: form.imovel_id === s.imovelId ? '#eff6ff' : 'white', color: '#334155', fontSize: 12, fontWeight: 600, cursor: 'pointer', maxWidth: 220, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{s.titulo}</button>
              ))}
            </div>
          </div>
        )}
        <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
          <input placeholder="Título do imóvel *" value={form.titulo} onChange={e => setForm(f => ({ ...f, titulo: e.target.value }))} style={inp} />
          <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 2fr) minmax(0, 1fr)', gap: 8 }}>
            <input placeholder="Cidade" value={form.cidade} onChange={e => setForm(f => ({ ...f, cidade: e.target.value }))} style={inp} />
            <input placeholder="UF" maxLength={2} value={form.estado} onChange={e => setForm(f => ({ ...f, estado: e.target.value.toUpperCase() }))} style={inp} />
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1fr) minmax(0, 1fr)', gap: 8 }}>
            <input placeholder="Valor arrematado (R$)" inputMode="decimal" value={form.valor} onChange={e => setForm(f => ({ ...f, valor: e.target.value }))} style={inp} />
            <input type="date" value={form.data} onChange={e => setForm(f => ({ ...f, data: e.target.value }))} style={inp} />
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1fr) minmax(0, 1fr)', gap: 8 }}>
            <select value={form.modalidade} onChange={e => setForm(f => ({ ...f, modalidade: e.target.value }))} style={inp}>
              <option value="extrajudicial">Extrajudicial</option>
              <option value="judicial">Judicial</option>
            </select>
            <input placeholder="Nº do processo (CNJ, se houver)" value={form.numero_processo} onChange={e => setForm(f => ({ ...f, numero_processo: e.target.value }))} style={inp} />
          </div>
          <div style={{ fontSize: 11, color: '#94a3b8', marginTop: -4 }}>Com o nº do processo acompanhamos a evolução no CNJ até o encerramento. Depois de registrar, você anexa os documentos.</div>
          <button onClick={salvar} disabled={!form.titulo.trim() || salvando} style={{ padding: '12px', background: '#059669', color: 'white', border: 'none', borderRadius: 10, fontWeight: 800, fontSize: 14, cursor: 'pointer', opacity: form.titulo.trim() && !salvando ? 1 : 0.5 }}>
            {salvando ? 'Salvando…' : 'Registrar arrematação'}
          </button>
        </div>
      </div>
    </div>
  );
}

// ─────────────────────────────────────────────────────────────────────────────
export default function Arrematados() {
  const nav = useNavigate();
  const loc = useLocation();
  const [params] = useSearchParams();
  const isMobile = useIsMobile();
  const [prefill, setPrefill] = React.useState(null);
  const { user, effectiveUserId, impersonate, role } = useAuth();
  const STAFF_ROLES = ['admin', 'consultor', 'analista', 'advogado'];
  const ehStaff = STAFF_ROLES.includes(role);
  // Visão direta da equipe (22/09, pedido do dono, vindo do menu Assessorados): "ir
  // diretamente aos imoveis arrematados... mas sem ser pelo modo suporte" — modo suporte
  // (iniciarSuporte/impersonate) troca o `effectiveRole` inteiro e com ele a navegação/menu
  // do app pro do CLIENTE, o que redirecionava a equipe pra Home em vez de ficar em
  // /arrematados. Este caminho NÃO impersona: só troca QUAL user_id é consultado, mantendo
  // a equipe com seu próprio papel/menu. RLS já autoriza (o comentário de iniciarSuporte em
  // AuthContext confirma: "os dados continuam protegidos por RLS", a sessão real nunca muda).
  const clienteIdParam = params.get('cliente_id');
  const nomeClienteParam = params.get('nome');
  const visaoEquipeDireta = ehStaff && /^[0-9a-f-]{36}$/i.test(clienteIdParam || '');
  const soLeitura = !!impersonate || visaoEquipeDireta; // só visualiza/anexa; não lança financeiro em nome do cliente sem impersonar de verdade
  // ANEXAR docs complementares: o dono (fora do modo suporte) OU quem está no suporte (staff).
  // O upload-anexo já autoriza staff no servidor; aqui liberamos a UI no modo suporte.
  const permitirAnexo = !soLeitura || ehStaff;
  const { analises, documentais } = useAnalises();
  const uid = visaoEquipeDireta ? clienteIdParam : (effectiveUserId || user?.id || null);
  const [arrematados, setArrematados] = React.useState([]);
  const [saldos, setSaldos] = React.useState({}); // arrematado_id → saldo
  const [confirmacoes, setConfirmacoes] = React.useState({}); // arrematado_id → { status, motivo } (05/10, #34)
  // 06/10 (dono): arremate em que a EQUIPE registrou algo (andamento do processo, documento) não mostra o
  // "×" ao cliente — o banco já recusa (gatilho arrematados_protege_andamento); isto só não oferece o botão.
  // null = não consegui ler → esconde (lado seguro: o cliente não perde o botão de nada que precise).
  const [protegidos, setProtegidos] = React.useState(new Set());
  const [nDocs, setNDocs] = React.useState({});    // imovel_id → nº de anexos
  const [mercado, setMercado] = React.useState({}); // imovel_id → valorMercado
  const [avals, setAvals] = React.useState({});     // imovel_id → valor_avaliacao
  const [processos, setProcessos] = React.useState({}); // imovel_id → {modalidade, numero_processo}
  const [casosSit, setCasosSit] = React.useState([]);   // casos de assessoria do cliente (situação do imóvel)
  const [veiculos, setVeiculos] = React.useState(null); // veiculo_casos do cliente; null = leitura falhou
  const [loading, setLoading] = React.useState(true);
  const [sel, setSel] = React.useState(null);
  const [selVeic, setSelVeic] = React.useState(null); // veículo aberto (19/12: versão do cliente, só leitura)
  const [novo, setNovo] = React.useState(false);
  const [verDocsPessoais, setVerDocsPessoais] = React.useState(false);
  const [verLinkDocs, setVerLinkDocs] = React.useState(false);
  const [erroCarga, setErroCarga] = React.useState(''); // leitura FALHOU (≠ nenhum arremate / saldo zero)

  const carregar = React.useCallback(async () => {
    if (!uid) return;
    setLoading(true);
    // 04/10: `error` conferido — o postgrest-js não lança, e `{ data }` sozinho fazia uma
    // falha de leitura virar "Você ainda não fez nenhuma arrematação".
    const { data, error: errLista } = await supabase.from('arrematados').select('*').eq('user_id', uid).order('updated_at', { ascending: false });
    if (errLista) {
      setErroCarga('Não foi possível carregar seus arrematados — tente de novo.');
      setLoading(false);
      return;
    }
    setErroCarga('');
    const lista = Array.isArray(data) ? data : [];
    setArrematados(lista);
    // 19/12: situação por imóvel (caso de assessoria) e os VEÍCULOS arrematados, que não moram em `arrematados`.
    const [{ data: cs0, error: errCs }, { data: vs, error: errV }] = await Promise.all([
      supabase.from('casos').select('imovel_id,imovel_valor,arrematado_em,posse_em,registro_em').eq('cliente_id', uid),
      supabase.from('veiculo_casos').select('id,titulo,marca,modelo,ano_modelo,cor,placa,etapa,etapa_em,valor_arremate,valor_total_pago,valor_fipe,data_arremate,local_retirada,retirada_desde,estadia_a_partir,estadia_diaria,link_lote,leiloeiro,plataforma,evento,lote').eq('cliente_id', uid).neq('etapa', 'cancelado').order('criado_em', { ascending: false }),
    ]);
    if (errCs) console.warn('[arrematados] casos ilegíveis:', errCs.message);
    if (errV) console.warn('[arrematados] veículos ilegíveis:', errV.message);
    setCasosSit(errCs ? [] : (cs0 || []));
    setVeiculos(errV ? null : (vs || []));
    // Situação do arremate (05/10, #34): sem linha = declarado; a equipe confirma ou recusa.
    if (lista.length) {
      const { data: cs, error: errC } = await supabase.from('arremate_confirmacao').select('arrematado_id,status,motivo,em').in('arrematado_id', lista.map(a => a.id));
      if (errC) console.warn('[arrematados] situação da confirmação ilegível:', errC.message);
      setConfirmacoes(errC ? null : Object.fromEntries((cs || []).map(c => [c.arrematado_id, c])));
      const { data: prot, error: errP } = await supabase.rpc('arremates_com_registro_equipe');
      if (errP) console.warn('[arrematados] registros da equipe ilegíveis:', errP.message);
      setProtegidos(errP ? null : new Set((prot || []).map(x => (typeof x === 'string' ? x : x?.arremates_com_registro_equipe))));
    }
    if (lista.length) {
      // saldo por arrematado. 04/10: em erro NÃO zera — saldo desconhecido não é R$ 0.
      const { data: ls, error: errLs } = await supabase.from('arrematado_lancamentos').select('arrematado_id,tipo,valor').in('arrematado_id', lista.map(a => a.id));
      if (errLs) {
        setErroCarga('Não foi possível carregar os saldos dos arrematados — tente de novo.');
        setSaldos(null);
      } else {
        const acc = {};
        (ls || []).forEach(l => { acc[l.arrematado_id] = (acc[l.arrematado_id] || 0) + (l.tipo === 'entrada' ? 1 : -1) * Number(l.valor || 0); });
        setSaldos(acc);
      }
      // números por imóvel: nº de documentos (imovel_anexos) + valor de mercado (relatório)
      // `filter(ehUuid)` e não `filter(Boolean)`: um único id local na lista fazia as três
      // consultas `.in(...)` abaixo falharem de uma vez, zerando docs e avaliações de TODOS
      // os arremates do usuário. Um registro ruim não pode contaminar os bons.
      const imovelIds = [...new Set(lista.map(a => a.imovel_id).filter(ehUuid))];
      if (imovelIds.length) {
        // 19/10 (forma 2): o postgrest-js NÃO lança em 4xx/5xx — o try/catch nunca via o erro e
        // a falha virava "0 documentos" / "—" com cara de resposta. Agora `error` é conferido e
        // vira aviso (sem sobrescrever um aviso de carga já posto acima).
        const falhas = [];
        try {
          const { data: an, error: errAn } = await supabase.from('imovel_anexos').select('imovel_id').in('imovel_id', imovelIds).or(ANEXO_COM_ARQUIVO);
          if (errAn) throw errAn;
          const dc = {}; (an || []).forEach(x => { dc[x.imovel_id] = (dc[x.imovel_id] || 0) + 1; }); setNDocs(dc);
        } catch (e) { console.warn('[arrematados] contagem de documentos:', e?.message || e); falhas.push('a contagem de documentos'); setNDocs({}); }
        try {
          const { data: am, error: errAm } = await supabase.from('analises_mercado').select('imovel_id,result,updated_at').eq('user_id', uid).in('imovel_id', imovelIds).eq('status', 'concluida').order('updated_at', { ascending: false });
          if (errAm) throw errAm;
          // Mesma regra da ficha do arremate: zero = não estimado, não é um valor.
          const mm = {}; (am || []).forEach(x => { if (!(x.imovel_id in mm)) mm[x.imovel_id] = Number(x.result?.valorMercado) > 0 ? Number(x.result.valorMercado) : null; }); setMercado(mm);
        } catch (e) { console.warn('[arrematados] valor de mercado:', e?.message || e); falhas.push('o valor de mercado'); setMercado({}); }
        try {
          const { data: iv, error: errIv } = await supabase.from('imoveis_leilao_mascarado').select('id,valor_avaliacao,modalidade,numero_processo').in('id', imovelIds);
          if (errIv) throw errIv;
          const av = {}; const proc = {};
          (iv || []).forEach(x => { av[x.id] = x.valor_avaliacao ?? null; proc[x.id] = { modalidade: x.modalidade, numero_processo: x.numero_processo }; });
          setAvals(av); setProcessos(proc);
        } catch (e) { console.warn('[arrematados] avaliação/processo:', e?.message || e); falhas.push('a avaliação e o processo'); setAvals({}); setProcessos({}); }
        if (falhas.length) setErroCarga(prev => prev || `Não foi possível carregar ${falhas.join(', ')} dos arrematados — os números abaixo podem estar incompletos. Tente de novo.`);
      } else { setNDocs({}); setMercado({}); setAvals({}); setProcessos({}); }
    } else { setSaldos({}); setNDocs({}); setMercado({}); setAvals({}); setProcessos({}); }
    setLoading(false);
  }, [uid]);
  React.useEffect(() => { carregar(); }, [carregar]);

  // Veio de "✅ Arrematei!" (Painel) com o imóvel pré-preenchido → abre o registro.
  // Em modo suporte não abre (o registro é ação do próprio assinante).
  React.useEffect(() => {
    if (loc.state?.prefill && !soLeitura) {
      setPrefill(loc.state.prefill);
      setNovo(true);
      nav('.', { replace: true, state: {} }); // não reabre ao voltar
    }
  }, [loc.state]); // eslint-disable-line

  const sugestoes = React.useMemo(() => {
    const by = {};
    [...(analises || []), ...(documentais || [])].forEach(a => { if (a?.imovelId && !by[a.imovelId]) by[a.imovelId] = a; });
    return Object.values(by);
  }, [analises, documentais]);

  const criar = async (payload) => {
    const { data, error } = await supabase.from('arrematados').insert({ user_id: uid, status: 'arrematado', ...payload }).select().single();
    // 04/10: antes, uma falha aqui só devolvia ao formulário, sem dizer nada.
    if (error || !data) {
      // 05/10 (#34): um arrematante por lote (índice único) e só Assessoria/Club registram (RLS).
      if (error?.code === '23505') { alert('Este imóvel já tem um arremate registrado no BidPro. Se foi você quem arrematou, fale com a equipe.'); return; }
      if (error?.code === '42501') { alert('O registro de arremate é exclusivo dos planos Assessoria e Leilão Club. Fale com a equipe para registrar.'); return; }
      alert(`Não foi possível registrar a arrematação — tente de novo.${error?.message ? `\n\n${error.message}` : ''}`);
      return;
    }
    if (payload.valor_arrematacao) {
      // 04/10: resultado conferido. O arremate fica (já foi criado); só avisamos que o
      // lançamento de "Arrematação" não entrou, para o saldo não sair errado em silêncio.
      const { error: errLanc } = await supabase.from('arrematado_lancamentos').insert({ arrematado_id: data.id, user_id: uid, tipo: 'saida', categoria: 'Arrematação', valor: payload.valor_arrematacao, data: payload.data_arrematacao || null });
      if (errLanc) alert('O arremate foi registrado, mas o lançamento do valor de arrematação não foi salvo. Adicione-o manualmente no Financeiro do arremate.');
    }
    setNovo(false);
    setPrefill(null);
    await carregar();
    // Abre a tela do arremate já nos Documentos — é onde anexa auto/carta,
    // contrato do banco, escritura, matrícula registrada.
    setSel({ ...data, _abaInicial: 'documentos' });
  };

  const remover = async (id, e) => {
    e.stopPropagation();
    if (!confirm('Remover este arrematado? Os lançamentos e a lista de documentos serão apagados. (Arremate com andamento do processo registrado pela equipe não pode ser removido.)')) return;
    // 19/08: mesma prova do delLanc — o diálogo diz "não há como desfazer"; a tela não pode
    // dizer que apagou o que a RLS não deixou.
    const { data: apagados, error } = await supabase.from('arrematados').delete().eq('id', id).select('id');
    // 06/10: o banco recusa (gatilho arrematados_protege_andamento) arremate com andamento do processo —
    // o cascade apagava o diário que a equipe registrou. Mostra o motivo, não um "não foi possível" mudo.
    if (error?.hint === 'andamento_registrado') { alert(error.message); return; }
    if (error || !apagados?.length) { alert('Não foi possível remover este arrematado.'); return; }
    setArrematados(prev => prev.filter(a => a.id !== id));
  };

  const acaoBtn = (label, Icon, cor, onClick) => (
    <button onClick={onClick} style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '10px 16px', background: 'white', color: cor, border: `1px solid ${cor}33`, borderRadius: 12, fontWeight: 700, fontSize: 13, cursor: 'pointer' }}>
      <Icon size={16} /> {label}
    </button>
  );

  return (
    <div style={{ maxWidth: (sel || selVeic) && !isMobile ? 1200 : 900, margin: '0 auto', padding: isMobile ? '16px 12px' : '28px 20px', display: 'flex', flexDirection: 'column', gap: 16 }}>
      {(sel || selVeic) ? (
        // OPERAÇÃO ABERTA (19/12, dono): no computador, a lista de imóveis e veículos fica à esquerda e a situação da
        // operação escolhida à direita, como na tela da equipe. No celular, o detalhe ocupa a tela toda.
        <div style={isMobile ? undefined : { display: 'grid', gridTemplateColumns: '300px minmax(0, 1fr)', gap: 18, alignItems: 'start' }}>
          {!isMobile && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8, position: 'sticky', top: 82 }}>
              <div style={{ fontSize: 11, fontWeight: 800, color: '#94a3b8', textTransform: 'uppercase', letterSpacing: 0.5, margin: '0 2px' }}>Suas operações</div>
              {[...arrematados.map((a) => ({ tipo: 'imovel', id: a.id, obj: a, titulo: a.titulo || 'Imóvel', sub: [a.cidade, a.estado].filter(Boolean).join(', '), sit: situacaoImovel(a, casosSit) })),
                ...(veiculos || []).map((v) => ({ tipo: 'veiculo', id: v.id, obj: v, titulo: v.titulo || [v.marca, v.modelo, v.ano_modelo].filter(Boolean).join(' ') || 'Veículo', sub: VEIC_ETAPA[v.etapa] || v.etapa, sit: situacaoVeiculo(v) }))]
                .map((it) => {
                  const ativo = it.tipo === 'imovel' ? sel?.id === it.id : selVeic?.id === it.id;
                  const [bg, c] = SIT_COR[it.sit.k];
                  return (
                    <button key={`${it.tipo}-${it.id}`} onClick={() => { if (it.tipo === 'imovel') { setSelVeic(null); setSel(it.obj); } else { setSel(null); setSelVeic(it.obj); } window.scrollTo({ top: 0 }); }}
                      style={{ textAlign: 'left', background: 'white', border: ativo ? '2px solid #0D63DB' : '1px solid #e2e8f0', borderRadius: 12, padding: ativo ? '9px 11px' : '10px 12px', cursor: 'pointer', fontFamily: 'inherit' }}>
                      <div style={{ fontSize: 11, fontWeight: 800, color: '#94a3b8', textTransform: 'uppercase' }}>{it.tipo === 'imovel' ? 'Imóvel' : 'Veículo'}</div>
                      <div style={{ fontSize: 13.5, fontWeight: 800, color: '#111', lineHeight: 1.3, display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical', overflow: 'hidden' }}>{it.titulo}</div>
                      {it.sub && <div style={{ fontSize: 12, color: '#64748b', marginTop: 2 }}>{it.sub}</div>}
                      <span style={{ display: 'inline-block', marginTop: 6, fontSize: 10.5, fontWeight: 800, padding: '2px 8px', borderRadius: 20, background: bg, color: c }}>{it.sit.k === 'concluida' ? '✓ ' : '⏳ '}{it.sit.l}</span>
                    </button>
                  );
                })}
            </div>
          )}
          <div style={{ minWidth: 0 }}>
            {sel ? (
              <Detalhe key={sel.id} arr={sel} caso={casoDoImovel(sel, casosSit)} soLeitura={soLeitura} ehEquipe={['admin', 'analista', 'consultor', 'advogado'].includes(role)} podeRemover={['admin', 'analista'].includes(role)} permitirAnexo={permitirAnexo} onBack={() => { setSel(null); carregar(); }} onChange={(u) => { setSel(u); setArrematados(prev => prev.map(a => a.id === u.id ? u : a)); }} />
            ) : (
              <VeiculoClienteDetalhe key={selVeic.id} v={selVeic} ehStaff={ehStaff} onBack={() => setSelVeic(null)} onAbrirGestao={() => nav(`/admin/veiculos-arrematados?caso=${selVeic.id}`)} />
            )}
          </div>
        </div>
      ) : (
      <>
      <div>
        {visaoEquipeDireta && (
          <button onClick={() => nav('/assessorados')} style={{ display: 'inline-flex', alignItems: 'center', gap: 5, background: 'none', border: 'none', padding: 0, fontSize: 12.5, fontWeight: 700, color: '#0D63DB', cursor: 'pointer', marginBottom: 6 }}>
            <ChevronLeft size={14} /> Assessorados
          </button>
        )}
        <div style={{ fontSize: 11, color: '#94a3b8', fontWeight: 700, textTransform: 'uppercase', letterSpacing: 1 }}>BidPro Brasil</div>
        <h1 style={{ fontSize: 24, fontWeight: 900, color: '#111', margin: '2px 0 0', display: 'flex', alignItems: 'center', gap: 9 }}>
          <Home size={22} color="#059669" /> {visaoEquipeDireta ? `Arrematados de ${nomeClienteParam || 'cliente'}` : 'Meus Arrematados'}
        </h1>
      </div>

      {impersonate && (
        <div style={{ background: '#fff7ed', border: '1px solid #fed7aa', borderRadius: 10, padding: '9px 12px', fontSize: 12.5, color: '#9a3412', fontWeight: 600 }}>
          👁 Modo suporte — somente visualização. Você acompanha as telas do assinante para orientá-lo; alterações são feitas por ele.
        </div>
      )}
      {visaoEquipeDireta && (
        <div style={{ background: '#eff6ff', border: '1px solid #bfdbfe', borderRadius: 10, padding: '9px 12px', fontSize: 12.5, color: '#1e40af', fontWeight: 600 }}>
          👥 Visualizando como equipe — sem entrar em modo suporte. Você pode anexar documentos (do arremate e pessoais), mas lançamentos financeiros e novos registros continuam sendo do próprio cliente.
        </div>
      )}
      <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
        {!soLeitura && ['assessorado', 'clube', 'admin'].includes(role) && acaoBtn('Registrar arrematação', Plus, '#059669', () => setNovo(true))}
        {acaoBtn('Minhas análises', Search, '#0D63DB', () => nav('/analises'))}
        {ehStaff && uid && acaoBtn('Doc. pessoais', User, '#7c3aed', () => setVerDocsPessoais(true))}
        {visaoEquipeDireta && acaoBtn('Link para o cliente enviar documentos', Link2, '#0D63DB', () => setVerLinkDocs(true))}
        {visaoEquipeDireta && acaoBtn('Oportunidades', Target, '#7c3aed', () => nav(`/assessorados/${clienteIdParam}/oportunidades?nome=${encodeURIComponent(nomeClienteParam || '')}`))}
      </div>

      {erroCarga && !loading && (
        <div style={{ background: '#fef2f2', border: '1px solid #fecaca', borderRadius: 10, padding: '9px 12px', fontSize: 12.5, color: '#991b1b', fontWeight: 600, display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
          ⚠️ {erroCarga}
          <button onClick={carregar} style={{ background: 'white', color: '#991b1b', border: '1px solid #fecaca', borderRadius: 8, padding: '4px 10px', fontWeight: 700, fontSize: 12, cursor: 'pointer' }}>Tentar de novo</button>
        </div>
      )}
      {loading ? (
        <div style={{ color: '#94a3b8', fontSize: 14, padding: 20 }}>Carregando…</div>
      ) : (erroCarga && arrematados.length === 0) ? null : (arrematados.length === 0 && veiculos?.length) ? null : arrematados.length === 0 ? (
        <div style={{ background: 'white', border: '1px solid #e2e8f0', borderRadius: 16, padding: '48px 24px', textAlign: 'center' }}>
          <Home size={40} color="#cbd5e1" />
          <div style={{ fontSize: 15, fontWeight: 800, color: '#334155', margin: '14px 0 6px' }}>{soLeitura ? 'Nenhuma arrematação registrada' : 'Você ainda não fez nenhuma arrematação'}</div>
          <div style={{ fontSize: 13, color: '#64748b', marginBottom: 18, lineHeight: 1.6, maxWidth: 460, margin: '0 auto 18px' }}>
            {soLeitura
              ? 'O assinante ainda não registrou nenhuma arrematação.'
              : 'O BidPro Brasil vai te auxiliar a encontrar a oportunidade certa para o seu perfil. Navegue pelos leilões de todo o Brasil, gere os relatórios dos imóveis que chamarem sua atenção e, quando arrematar, registre aqui para acompanhar documentos e financeiro.'}
          </div>
          {!soLeitura && (
            <div style={{ display: 'flex', gap: 10, justifyContent: 'center', flexWrap: 'wrap' }}>
              <button onClick={() => nav('/buscar')} style={{ display: 'inline-flex', alignItems: 'center', gap: 8, padding: '12px 22px', background: '#0D63DB', color: 'white', border: 'none', borderRadius: 12, fontWeight: 800, fontSize: 14, cursor: 'pointer' }}>
                <Search size={16} /> Buscar oportunidades
              </button>
              {['assessorado', 'clube', 'admin'].includes(role) && (
              <button onClick={() => setNovo(true)} style={{ display: 'inline-flex', alignItems: 'center', gap: 8, padding: '12px 22px', background: 'white', color: '#059669', border: '1.5px solid #a7f3d0', borderRadius: 12, fontWeight: 800, fontSize: 14, cursor: 'pointer' }}>
                <Plus size={16} /> Já arrematei — registrar
              </button>
              )}
            </div>
          )}
        </div>
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          {(() => {
            const sits = [...arrematados.map((a) => situacaoImovel(a, casosSit)), ...(veiculos || []).map(situacaoVeiculo)];
            const nA = sits.filter((x) => x.k === 'andamento').length, nC = sits.length - nA;
            return (
              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center', fontSize: 12.5, color: '#475569', margin: '2px 2px 4px' }}>
                <b style={{ color: '#111' }}>{arrematados.length} imóve{arrematados.length === 1 ? 'l' : 'is'}{veiculos?.length ? ` · ${veiculos.length} veículo${veiculos.length > 1 ? 's' : ''}` : ''}</b>
                {nA > 0 && <span style={{ fontWeight: 700, padding: '2px 8px', borderRadius: 20, background: SIT_COR.andamento[0], color: SIT_COR.andamento[1] }}>⏳ {nA} em andamento</span>}
                {nC > 0 && <span style={{ fontWeight: 700, padding: '2px 8px', borderRadius: 20, background: SIT_COR.concluida[0], color: SIT_COR.concluida[1] }}>✓ {nC} concluída{nC > 1 ? 's' : ''}</span>}
              </div>
            );
          })()}
          <div style={{ fontSize: 11, fontWeight: 800, color: '#94a3b8', textTransform: 'uppercase', letterSpacing: 0.5, margin: '4px 2px 0' }}>Imóveis</div>
          {arrematados.map(a => {
            const st = STATUS[a.status] || STATUS.arrematado;
            const conf = confirmacoes ? (confirmacoes[a.id] || { status: 'declarado' }) : null; // null = não li (não mostra)
            const CONF = { declarado: ['Aguardando confirmação da equipe', '#fff7ed', '#9a3412'], confirmado: ['Confirmado pela equipe ✓', '#ecfdf5', '#15803d'], recusado: ['Recusado pela equipe', '#fef2f2', '#b91c1c'] };
            const saldo = saldos ? (saldos[a.id] || 0) : null; // null = leitura falhou (04/10), não R$ 0
            const docsCount = a.imovel_id ? (nDocs[a.imovel_id] || 0) : (Array.isArray(a.documentos) ? a.documentos.length : 0);
            const arrematacao = Number(a.valor_arrematacao) || null;
            const vMerc = a.imovel_id ? (mercado[a.imovel_id] ?? null) : null;
            const aval = a.imovel_id ? (avals[a.imovel_id] ?? null) : null;
            const roe = (vMerc != null && arrematacao != null) ? (vMerc - arrematacao) : null;
            const roePct = (roe != null && arrematacao > 0) ? (roe / arrematacao) * 100 : null;
            // Modalidade/processo: vem de imoveis_leilao (operação atribuída pela equipe, via
            // imovel_id) OU do jsonb `imovel` (cliente registrou manualmente em "Já arrematei").
            const procInfo = a.imovel_id ? processos[a.imovel_id] : null;
            const modalidade = procInfo?.modalidade || a.imovel?.modalidade || null;
            const numeroProcesso = procInfo?.numero_processo || a.imovel?.numero_processo || null;
            return (
              <div key={a.id} onClick={() => setSel(a)}
                style={{ display: 'flex', alignItems: 'center', gap: 14, padding: '12px 14px', background: 'white', border: '1px solid #e2e8f0', borderRadius: 14, cursor: 'pointer' }}
                onMouseEnter={e => { e.currentTarget.style.boxShadow = '0 4px 14px rgba(0,0,0,0.08)'; }}
                onMouseLeave={e => { e.currentTarget.style.boxShadow = 'none'; }}>
                <div style={{ width: 64, height: 64, borderRadius: 10, overflow: 'hidden', flexShrink: 0, background: '#f1f5f9', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                  <FotoImovel imovel={a.imovel} imovelId={a.imovel_id || a.imovelId} iconSize={22} />
                </div>
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div style={{ fontSize: 14.5, fontWeight: 800, color: '#111', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{a.titulo || 'Imóvel'}</div>
                  <div style={{ fontSize: 12.5, color: '#64748b' }}>{[a.cidade, a.estado].filter(Boolean).join(', ')}</div>
                  <div style={{ fontSize: 12, display: 'flex', alignItems: 'center', gap: 8, marginTop: 4, flexWrap: 'wrap' }}>
                    {(() => { const sit = situacaoImovel(a, casosSit); const [bg, c] = SIT_COR[sit.k]; return (
                      <span style={{ fontSize: 11, fontWeight: 800, padding: '2px 8px', borderRadius: 20, background: bg, color: c }}>{sit.k === 'concluida' ? '✓ ' : '⏳ '}{sit.l}</span>); })()}
                    {a.status && a.status !== 'arrematado' && <span style={{ fontSize: 11, fontWeight: 700, padding: '2px 8px', borderRadius: 20, background: st.bg, color: st.c }}>{st.l}</span>}
                    {conf && <span title={conf.status === 'recusado' && conf.motivo ? `Motivo: ${conf.motivo}` : (conf.status === 'declarado' ? 'Anexe o auto de arrematação ou o comprovante de pagamento em Documentos' : '')}
                      style={{ fontSize: 11, fontWeight: 700, padding: '2px 8px', borderRadius: 20, background: CONF[conf.status][1], color: CONF[conf.status][2] }}>
                      {CONF[conf.status][0]}{conf.status === 'recusado' && conf.motivo ? `: ${conf.motivo.slice(0, 80)}` : ''}</span>}
                    {modalidade && (
                      <span style={{ fontSize: 11, fontWeight: 700, padding: '2px 8px', borderRadius: 20, background: '#f1f5f9', color: '#475569' }}>
                        {MODALIDADE_LABEL[modalidade] || modalidade}
                      </span>
                    )}
                    {modalidade === 'judicial' && numeroProcesso && (
                      <span style={{ color: '#64748b' }}>Proc. {numeroProcesso}</span>
                    )}
                    <span style={{ color: '#94a3b8' }}><FileText size={11} style={{ verticalAlign: -1 }} /> {docsCount} doc{docsCount !== 1 ? 's' : ''}</span>
                    {aval != null && <span style={{ color: '#64748b', fontWeight: 700 }}>Aval. {brl(aval)}</span>}
                    {vMerc != null && <span style={{ color: '#0d9488', fontWeight: 700 }}>Mercado {brl(vMerc)}</span>}
                    {arrematacao != null && <span style={{ color: '#0D63DB', fontWeight: 700 }}>Arremat. {brl(arrematacao)}</span>}
                    {roe != null && <span style={{ color: roe >= 0 ? '#15803d' : '#dc2626', fontWeight: 700 }}>ROE {roe >= 0 ? '+' : ''}{brl(roe)}{roePct != null ? ` · ${roePct >= 0 ? '+' : ''}${roePct.toFixed(0)}%` : ''}</span>}
                    <span style={{ fontWeight: 700, color: saldo == null ? '#94a3b8' : saldo >= 0 ? '#0D63DB' : '#dc2626' }}>Saldo {saldo == null ? 'indisponível' : brl(saldo)}</span>
                  </div>
                </div>
                {/* Confirmado é registro do negócio: só a equipe remove (o banco também bloqueia). */}
                {!soLeitura && conf?.status !== 'confirmado' && protegidos && !protegidos.has(a.id) && <button onClick={(e) => remover(a.id, e)} title="Remover" style={{ background: 'none', border: 'none', color: '#cbd5e1', cursor: 'pointer', fontSize: 20, lineHeight: 1, padding: 4, flexShrink: 0 }}>×</button>}
              </div>
            );
          })}
        </div>
      )}
      {/* VEÍCULOS ARREMATADOS (19/12, dono): moram em veiculo_casos, não em arrematados — a lista só mostrava imóveis. */}
      {veiculos === null && !loading && (
        <div style={{ marginTop: 14, fontSize: 12.5, color: '#c2410c', background: '#fff7ed', border: '1px solid #fed7aa', borderRadius: 10, padding: '8px 12px' }}>
          Não consegui carregar os veículos arrematados agora. Recarregue em instantes.
        </div>
      )}
      {veiculos?.length > 0 && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 8, marginTop: 14 }}>
          <div style={{ fontSize: 11, fontWeight: 800, color: '#94a3b8', textTransform: 'uppercase', letterSpacing: 0.5, margin: '0 2px' }}>Veículos</div>
          {veiculos.map((v) => {
            const sit = situacaoVeiculo(v); const [bg, c] = SIT_COR[sit.k];
            const valor = Number(v.valor_total_pago) || Number(v.valor_arremate) || null;
            const fipe = Number(v.valor_fipe) || null;
            return (
              <div key={v.id} onClick={() => { setSelVeic(v); window.scrollTo({ top: 0 }); }}
                style={{ display: 'flex', alignItems: 'center', gap: 14, padding: '12px 14px', background: 'white', border: '1px solid #e2e8f0', borderRadius: 14, cursor: 'pointer' }}
                onMouseEnter={e => { e.currentTarget.style.boxShadow = '0 4px 14px rgba(0,0,0,0.08)'; }}
                onMouseLeave={e => { e.currentTarget.style.boxShadow = 'none'; }}>
                <div style={{ width: 64, height: 64, borderRadius: 10, flexShrink: 0, background: '#f1f5f9', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 26 }}>🚗</div>
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div style={{ fontSize: 14.5, fontWeight: 800, color: '#111', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                    {v.titulo || [v.marca, v.modelo, v.ano_modelo].filter(Boolean).join(' ') || 'Veículo'}
                  </div>
                  <div style={{ fontSize: 12.5, color: '#64748b' }}>Etapa: {VEIC_ETAPA[v.etapa] || v.etapa}{v.etapa_em ? ` desde ${new Date(v.etapa_em).toLocaleDateString('pt-BR')}` : ''}{v.placa ? ` · placa ${v.placa}` : ''}</div>
                  <div style={{ fontSize: 12, display: 'flex', alignItems: 'center', gap: 8, marginTop: 4, flexWrap: 'wrap' }}>
                    <span style={{ fontSize: 11, fontWeight: 800, padding: '2px 8px', borderRadius: 20, background: bg, color: c }}>{sit.k === 'concluida' ? '✓ ' : '⏳ '}{sit.l}</span>
                    {fipe != null && <span style={{ color: '#64748b', fontWeight: 700 }}>FIPE {brl(fipe)}</span>}
                    {valor != null && <span style={{ color: '#0D63DB', fontWeight: 700 }}>Arremat. {brl(valor)}</span>}
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}
      </>
      )}

      {novo && <NovoArrematado onClose={() => { setNovo(false); setPrefill(null); }} onCriar={criar} sugestoes={sugestoes} inicial={prefill} />}
      {verLinkDocs && <LinkDocumentos uid={uid} onClose={() => setVerLinkDocs(false)} />}
      {verDocsPessoais && <DocsPessoaisPainel uid={uid} onClose={() => setVerDocsPessoais(false)} />}
    </div>
  );
}
