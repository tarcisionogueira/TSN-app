import React, { useState, useEffect, useRef } from 'react';
import AvisoSplitAsaas from '../components/AvisoSplitAsaas';
import RepasseAutomatico from '../components/RepasseAutomatico';
import { useNavigate, useLocation } from 'react-router-dom';
import { useAuth } from '../contexts/AuthContext';
import { supabase } from '../utils/supabase';
import { useIsMobile } from '../utils/useIsMobile';
import { BarChart2, Bell, BellOff, Camera, ShieldCheck, MapPin, CreditCard, ArrowRight, ArrowDownCircle, Check } from 'lucide-react';
import { apiCall } from '../utils/apiCall';
import { limparCnpj, cnpjValido } from '../utils/cnpj';
import { reportarErroCliente } from '../utils/reportarErro';
import { pushSuportado, statusPermissao, ativarPush, desativarPush, getSubscriptionAtiva } from '../utils/push';
import { ESTADOS_UF } from '../data/cidades';
import CidadeAutocomplete from '../components/CidadeAutocomplete';
import ContinuarNoCelular from '../components/ContinuarNoCelular';
import CapturaCamera from '../components/CapturaCamera';
import { usePlanos } from '../contexts/PlanosContext';
import { PLANOS as PLANOS_STATIC } from '../data/cursos';
import { emailVisivel } from '../utils/identidadeVisivel.js';
import { ACEITA_DOCUMENTO } from '../utils/arquivo';
import TriagemPerfil from '../components/TriagemPerfil';

// Ordem hierárquica dos planos compráveis (para o quadro de upgrade/downgrade).
const ORDEM_PLANOS = ['explorador', 'top2', 'assessorado', 'clube'];
// Papéis de CLIENTE (têm assinatura a gerenciar). Operacionais (admin/consultor/…) não.
const ROLES_CLIENTE = ['explorador', 'top2', 'top2_anual', 'assessorado', 'assessorado_anual', 'clube', 'clube_anual'];

const fmtBRL = (v) => v ? 'R$ ' + Number(v).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : '—';
const fmtData = (d) => d ? new Date(d).toLocaleDateString('pt-BR') : '—';

// Quem tem caminho de recebimento na plataforma. O EXPLORADOR entrou aqui em 08/08: o
// parceiro grátis passou a ganhar comissão, e sem isto ele acumulava saldo sem NUNCA ver a
// tela de saque nem a de cadastro da empresa — dinheiro dele, invisível para ele.
const ROLES_COM_COMISSAO = ['admin', 'consultor', 'analista', 'advogado', 'explorador'];
// Clientes PAGANTES também recebem comissão (Programa de Parceiros — rede multinível) e
// precisam ver saldo/saque + o relatório da rede.
const ROLES_PAGOS_CLIENTE = ['top2', 'top2_anual', 'assessorado', 'assessorado_anual', 'clube', 'clube_anual'];
// Contas OPERACIONAIS — as que acessam as RPCs admin_* (cota, métricas financeiras, dado de
// cliente). Auditoria de segurança de 18/09: MFA estava zerado em auth.mfa_factors pro projeto
// inteiro, e essas são as contas que mais perdem com uma senha vazada. 2FA aparece só pra elas.
const ROLES_STAFF = ['admin', 'analista', 'advogado', 'consultor'];

const ROLE_LABELS = {
  admin: 'Administrador',
  analista: 'Analista',
  consultor: 'Consultor',
  advogado: 'Advogado',
  explorador: 'Explorador',
  top2: 'Investidor Pro',
  assessorado: 'Assessorado',
  clube: 'Clube',
};

const ROLE_COLORS = {
  admin: '#7c3aed',
  analista: '#0284c7',
  consultor: '#0891b2',
  advogado: '#7c3aed',
  explorador: '#64748b',
  top2: '#d97706',
  assessorado: '#16a34a',
  clube: '#dc2626',
};

// Opções do perfil de investidor (espelham a triagem inicial). Deixamos o cliente
// corrigir aqui a qualquer momento — é o que direciona a recomendação de imóveis
// do e-mail semanal (objetivo + cidade de interesse).
const INV_OBJETIVOS = [
  ['revenda', '🔁 Comprar para revender'],
  ['locacao', '🏠 Comprar para alugar'],
  ['uso_proprio', '🔑 Comprar para uso'],
  ['incorporacao', '🏗️ Comprar para incorporar'],
];
// Valor disponível para operar em leilão (05/12). `ate_150k` fica só para quem já tinha (não some do select).
const INV_FAIXAS = [
  ['ate_50k', 'Até R$ 50 mil'],
  ['50_150k', 'R$ 50 a 150 mil'],
  ['150_400k', 'R$ 150 a 400 mil'],
  ['400k_1mi', 'R$ 400 mil a 1 milhão'],
  ['acima_1mi', 'Acima de R$ 1 milhão'],
];
const INV_PAGAMENTO = [
  ['a_vista', 'À vista'],
  ['financiado', 'Financiado'],
  ['avaliando', 'Ainda avaliando'],
];
const INV_CONSORCIO = [
  ['tem', 'Já tenho consórcio'],
  ['quero', 'Tenho interesse em consórcio'],
  ['nao', 'Não'],
];
const INV_PRAZO_LANCE = [
  ['30d', 'Nos próximos 30 dias'], ['3m', 'Em até 3 meses'], ['6m', 'Em até 6 meses'],
  ['estudando', 'Ainda estou estudando'], ['ja_opero', 'Já dou lances com frequência'],
];
const INV_PREOCUPACOES = [
  ['dividas_documentacao', 'Dívidas e documentação'], ['ocupado', 'Imóvel ocupado'], ['perder_dinheiro', 'Perder dinheiro'],
  ['calcular_lucro', 'Calcular se vale a pena'], ['tempo', 'Falta de tempo'], ['nenhuma', 'Nenhuma — já opero com segurança'],
];
const INV_EXPERIENCIA = [
  ['primeira', 'Primeira vez'],
  ['1_2', 'Já arrematei 1 a 2'],
  ['recorrente', 'Investidor recorrente'],
];
// Mesmas opções da TriagemPerfil (23/10) — decidem os veículos do e-mail de oportunidades.
const INV_VEICULOS = [['sim', 'Sim, tenho interesse'], ['nao', 'Não, só imóveis']];
const INV_TIPOS_VEICULO = [
  ['carro', 'Carros'], ['moto', 'Motos'], ['caminhao', 'Caminhões'],
  ['van_utilitario', 'Vans e utilitários'], ['onibus', 'Ônibus'], ['maquina', 'Máquinas'],
];
const INV_FAIXA_FIPE = [
  ['ate_50k', 'Até R$ 50 mil'], ['ate_100k', 'Até R$ 100 mil'], ['ate_150k', 'Até R$ 150 mil'], ['acima_150k', 'Acima de R$ 150 mil'],
];

// Card editável do perfil de investidor. Autossuficiente (carrega/salva sozinho),
// independente do formulário de dados cadastrais.
function PerfilInvestidorCard({ userId, isMobile, readOnly = false }) {
  const [f, setF] = useState(null); // null = carregando
  const [orig, setOrig] = useState(null);
  const [salvando, setSalvando] = useState(false);
  const [msg, setMsg] = useState(null);
  // Cidades além da 1ª (o Dossiê do PPA7D grava várias): este card só edita a 1ª e devolve o resto intacto.
  const [cidadesOrig, setCidadesOrig] = useState([]);

  useEffect(() => {
    if (!userId) return;
    supabase.from('perfis')
      .select('perfil_investidor, faixa_capital, forma_pagamento, consorcio_interesse, experiencia_leilao, primeiro_lance_prazo, preocupacoes, interesse_veiculos, veiculo_tipos, veiculo_faixa_fipe, cidades_interesse')
      .eq('id', userId).single()
      .then(({ data, error }) => {
        // Leitura falhou: o card fica escondido. Mostrá-lo vazio faria o salvar gravar null nos outros campos.
        if (error || !data) { console.warn('[perfil] perfil de investidor ilegível:', error?.message); return; }
        const c0 = Array.isArray(data?.cidades_interesse) && data.cidades_interesse[0] && typeof data.cidades_interesse[0] === 'object' ? data.cidades_interesse[0] : {};
        const snap = {
          perfil_investidor: data?.perfil_investidor || '',
          faixa_capital: data?.faixa_capital || '',
          forma_pagamento: data?.forma_pagamento || '',
          consorcio_interesse: data?.consorcio_interesse || '',
          experiencia_leilao: data?.experiencia_leilao || '',
          primeiro_lance_prazo: data?.primeiro_lance_prazo || '',
          preocupacoes: Array.isArray(data?.preocupacoes) ? data.preocupacoes : [],
          interesse_veiculos: data?.interesse_veiculos || '',
          veiculo_tipos: Array.isArray(data?.veiculo_tipos) ? data.veiculo_tipos : [],
          veiculo_faixa_fipe: data?.veiculo_faixa_fipe || '',
          cidade: c0.cidade || '', uf: c0.uf || '', raio_km: String(c0.raio_km || 50),
        };
        setCidadesOrig(Array.isArray(data?.cidades_interesse) ? data.cidades_interesse : []);
        setF(snap); setOrig(snap);
      });
  }, [userId]);

  if (!f) return null;
  const set = (k, v) => { setF(p => ({ ...p, [k]: v })); setMsg(null); };
  const dirty = orig && JSON.stringify(f) !== JSON.stringify(orig);

  const salvar = async () => {
    if (readOnly) { setMsg({ ok: false, texto: 'Modo suporte: visualização apenas.' }); return; }
    setSalvando(true); setMsg(null);
    const c0Orig = cidadesOrig[0] && typeof cidadesOrig[0] === 'object' ? cidadesOrig[0] : {};
    const cidadesResto = cidadesOrig.slice(1);
    const cidades = f.cidade.trim()
      ? [{ ...c0Orig, cidade: f.cidade.trim(), uf: (f.uf || '').trim().toUpperCase(), raio_km: Number(f.raio_km) || 50 }, ...cidadesResto]
      : cidadesResto;
    const { data: salvo, error } = await supabase.from('perfis').update({
      perfil_investidor: f.perfil_investidor || null,
      faixa_capital: f.faixa_capital || null,
      forma_pagamento: f.forma_pagamento || null,
      consorcio_interesse: f.consorcio_interesse || null,
      experiencia_leilao: f.experiencia_leilao || null,
      primeiro_lance_prazo: f.primeiro_lance_prazo || null,
      preocupacoes: f.preocupacoes.length ? f.preocupacoes : null,
      interesse_veiculos: f.interesse_veiculos || null,
      veiculo_tipos: f.interesse_veiculos === 'sim' && f.veiculo_tipos.length ? f.veiculo_tipos : null,
      veiculo_faixa_fipe: f.interesse_veiculos === 'sim' ? (f.veiculo_faixa_fipe || null) : null,
      cidades_interesse: cidades,
    }).eq('id', userId).select('id');
    setSalvando(false);
    // RLS que filtra a linha (sessão expirada) não dá erro — só o select prova que gravou.
    if (error || !salvo?.length) setMsg({ ok: false, texto: 'Não foi possível salvar. Tente novamente.' });
    else { setOrig({ ...f }); setMsg({ ok: true, texto: 'Perfil de investidor atualizado! As recomendações do seu e-mail passam a seguir essa intenção.' }); }
  };

  const selStyle = { width: '100%', padding: '10px 12px', border: '1px solid #e2e8f0', borderRadius: 8, fontSize: 13.5, color: '#111', background: 'white', outline: 'none', boxSizing: 'border-box' };
  const lbl = { display: 'block', fontSize: 12, fontWeight: 600, color: '#475569', marginBottom: 5 };
  const Campo = ({ label, campo, opts }) => (
    <div>
      <label style={lbl}>{label}</label>
      <select value={f[campo]} onChange={e => set(campo, e.target.value)} style={selStyle}>
        <option value="">Selecione…</option>
        {/* Valor antigo fora da lista atual (ex.: faixa "até R$ 150 mil") continua aparecendo, senão o select mostraria vazio. */}
        {f[campo] && !opts.some(([v]) => v === f[campo]) && <option value={f[campo]}>{campo === 'faixa_capital' && f[campo] === 'ate_150k' ? 'Até R$ 150 mil' : f[campo]}</option>}
        {opts.map(([v, t]) => <option key={v} value={v}>{t}</option>)}
      </select>
    </div>
  );

  return (
    <div style={{ background: 'white', borderRadius: 14, padding: isMobile ? '16px' : '24px', border: '1px solid #e2e8f0', marginBottom: 20 }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 6 }}>
        <BarChart2 size={18} color="#0D63DB" />
        <span style={{ fontSize: 15, fontWeight: 800, color: '#111111' }}>Perfil de investidor</span>
      </div>
      <p style={{ fontSize: 12.5, color: '#64748b', margin: '0 0 16px', lineHeight: 1.5 }}>
        É o que direciona a recomendação de imóveis e veículos que você recebe por e-mail. Ajuste sempre que sua intenção mudar.
      </p>

      <div style={{ display: 'grid', gridTemplateColumns: isMobile ? 'minmax(0, 1fr)' : 'minmax(0, 1fr) minmax(0, 1fr)', gap: 12 }}>
        <Campo label="Objetivo principal" campo="perfil_investidor" opts={INV_OBJETIVOS} />
        <Campo label="Faixa de capital" campo="faixa_capital" opts={INV_FAIXAS} />
        <Campo label="Forma de pagamento" campo="forma_pagamento" opts={INV_PAGAMENTO} />
        <Campo label="Consórcio" campo="consorcio_interesse" opts={INV_CONSORCIO} />
        <Campo label="Experiência com leilão" campo="experiencia_leilao" opts={INV_EXPERIENCIA} />
        <Campo label="Primeiro lance" campo="primeiro_lance_prazo" opts={INV_PRAZO_LANCE} />
        <div style={{ gridColumn: '1 / -1' }}>
          <label style={lbl}>O que mais te preocupa no leilão</label>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
            {INV_PREOCUPACOES.map(([v, t]) => {
              const on = f.preocupacoes.includes(v);
              const prox = on ? f.preocupacoes.filter(x => x !== v) : (v === 'nenhuma' ? ['nenhuma'] : [...f.preocupacoes.filter(x => x !== 'nenhuma'), v]);
              return (
                <button key={v} type="button" onClick={() => set('preocupacoes', prox)}
                  style={{ padding: '7px 12px', borderRadius: 20, fontSize: 12.5, fontWeight: 700, cursor: 'pointer',
                    border: on ? '1.5px solid #0D63DB' : '1px solid #e2e8f0', background: on ? '#eff6ff' : 'white', color: on ? '#0D63DB' : '#475569' }}>
                  {t}
                </button>
              );
            })}
          </div>
        </div>
        <Campo label="Leilão de veículos" campo="interesse_veiculos" opts={INV_VEICULOS} />
        {f.interesse_veiculos === 'sim' && <Campo label="Valor médio de FIPE" campo="veiculo_faixa_fipe" opts={INV_FAIXA_FIPE} />}
        {f.interesse_veiculos === 'sim' && (
          <div style={{ gridColumn: '1 / -1' }}>
            <label style={lbl}>Tipos de veículo</label>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
              {INV_TIPOS_VEICULO.map(([v, t]) => {
                const on = f.veiculo_tipos.includes(v);
                return (
                  <button key={v} type="button" onClick={() => set('veiculo_tipos', on ? f.veiculo_tipos.filter(x => x !== v) : [...f.veiculo_tipos, v])}
                    style={{ padding: '7px 12px', borderRadius: 20, fontSize: 12.5, fontWeight: 700, cursor: 'pointer',
                      border: on ? '1.5px solid #0D63DB' : '1px solid #e2e8f0', background: on ? '#eff6ff' : 'white', color: on ? '#0D63DB' : '#475569' }}>
                    {t}
                  </button>
                );
              })}
            </div>
          </div>
        )}
      </div>

      <div style={{ height: 1, background: '#f1f5f9', margin: '18px 0 14px' }} />
      <div style={{ display: 'flex', alignItems: 'center', gap: 7, marginBottom: 10 }}>
        <MapPin size={15} color="#0D63DB" />
        <span style={{ fontSize: 13, fontWeight: 700, color: '#334155' }}>Cidade/região de interesse</span>
      </div>
      <div style={{ display: 'grid', gridTemplateColumns: isMobile ? 'minmax(0, 1fr)' : 'minmax(0, 2fr) minmax(0, 1fr)', gap: 12, alignItems: 'start' }}>
        <div>
          <CidadeAutocomplete value={f.cidade} placeholder="Digite e selecione sua cidade…"
            onSelect={({ cidade, uf }) => setF(p => ({ ...p, cidade, uf }))} />
          {f.cidade && !f.uf && <div style={{ fontSize: 11, color: '#d97706', marginTop: 5 }}>Selecione a cidade na lista para vincular o estado (UF).</div>}
        </div>
        <select value={f.raio_km} onChange={e => set('raio_km', e.target.value)} style={selStyle}>
          <option value="25">Raio de 25 km</option>
          <option value="50">Raio de 50 km</option>
          <option value="100">Raio de 100 km</option>
          <option value="200">Raio de 200 km</option>
        </select>
      </div>
      {f.cidade && (
        <button type="button" onClick={() => setF(p => ({ ...p, cidade: '', uf: '' }))}
          style={{ marginTop: 8, background: 'none', border: 'none', color: '#94a3b8', fontSize: 12, fontWeight: 600, cursor: 'pointer', padding: 0 }}>
          Remover cidade de interesse
        </button>
      )}

      {msg && (
        <div style={{ marginTop: 14, padding: '9px 12px', borderRadius: 8, fontSize: 12.5, fontWeight: 600,
          background: msg.ok ? '#f0fdf4' : '#fef2f2', color: msg.ok ? '#16a34a' : '#dc2626', border: `1px solid ${msg.ok ? '#bbf7d0' : '#fecaca'}` }}>
          {msg.ok ? '✓ ' : '✕ '}{msg.texto}
        </div>
      )}

      <div style={{ marginTop: 16 }}>
        <button type="button" onClick={salvar} disabled={!dirty || salvando}
          style={{ padding: '10px 20px', background: (!dirty || salvando) ? '#e2e8f0' : '#0D63DB', color: (!dirty || salvando) ? '#94a3b8' : 'white',
            border: 'none', borderRadius: 9, fontWeight: 700, fontSize: 13, cursor: (!dirty || salvando) ? 'not-allowed' : 'pointer' }}>
          {salvando ? 'Salvando…' : dirty ? 'Salvar perfil de investidor' : 'Tudo salvo'}
        </button>
      </div>
    </div>
  );
}

export default function Perfil() {
  const { user, role, effectiveRole, impersonate, nome: nomePerfil } = useAuth();
  // MODO SUPORTE (admin/analista visualizando a conta de um cliente). Duas correções (20/08):
  //  • LEITURA: todos os dados são lidos por `uid` = a conta VISUALIZADA (impersonate) e não a
  //    do admin logado — senão o Perfil mostrava os dados do PRÓPRIO admin durante o suporte
  //    (vazamento reportado: "simulo o acesso e ainda traz os MEUS dados").
  //  • ESCRITA: TODA ação de mutação é bloqueada no suporte. As APIs (saque, cpf-set,
  //    lgpd-excluir, troca de senha via supabase.auth) usam a SESSÃO do admin — no suporte
  //    elas agiriam sobre a conta DO ADMIN (excluir/trocar senha do admin!). Suporte é só
  //    diagnóstico/visualização; para alterar, sai-se do modo suporte.
  const uid = impersonate?.id || user?.id;
  const emSuporte = !!impersonate;
  const guardaSuporte = (setMsg) => {
    if (!emSuporte) return false;
    setMsg?.({ tipo: 'erro', texto: 'Modo suporte: visualização apenas. Saia do modo suporte para alterar dados desta conta.' });
    return true;
  };
  const isMobile = useIsMobile();
  const nav = useNavigate();
  const loc = useLocation();
  const responder = new URLSearchParams(loc.search).get('responder') === '1';
  const [versaoInvestidor, setVersaoInvestidor] = useState(0);
  const planosLive = usePlanos();

  // Sub-abas do Meu Perfil (organização por funcionalidade). A "Assinatura" abre
  // primeiro — é onde vive a gestão de plano (antes espalhada no menu/topo).
  const abaInicial = new URLSearchParams(loc.search).get('aba') || 'assinatura';
  const [aba, setAba] = useState(abaInicial);
  useEffect(() => {
    const a = new URLSearchParams(loc.search).get('aba');
    if (a) setAba(a);
  }, [loc.search]);

  const [nome, setNome] = useState(impersonate?.nome || nomePerfil || user?.user_metadata?.nome || '');
  const [cpf, setCpf] = useState('');
  const [cpfInput, setCpfInput] = useState('');   // entrada quando ainda não há CPF salvo
  const [salvandoCpf, setSalvandoCpf] = useState(false);
  const [msgCpf, setMsgCpf] = useState(null);
  const [telefone, setTelefone] = useState('');
  const [chavePix, setChavePix] = useState('');
  const [end, setEnd] = useState({ cep: '', logradouro: '', numero: '', complemento: '', bairro: '', cidade: '', uf: '' });
  const [original, setOriginal] = useState(null); // snapshot dos campos editáveis (dirty + cancelar)
  const [cepLoading, setCepLoading] = useState(false);
  const [novaSenha, setNovaSenha] = useState('');
  const [confirmarSenha, setConfirmarSenha] = useState('');
  const [salvando, setSalvando] = useState(false);
  const [mensagem, setMensagem] = useState(null);

  // Validação de identidade (assessorado e clube)
  const ROLES_SELFIE = ['assessorado', 'clube'];
  const [identValidada, setIdentValidada] = useState(null); // null=carregando, true, false
  const [identPendente, setIdentPendente] = useState(false);
  const [selfieLoading, setSelfieLoading] = useState(false);
  const [selfieMsg, setSelfieMsg] = useState(null);
  const selfieRef = useRef();

  useEffect(() => {
    if (!uid || !ROLES_SELFIE.includes(role)) return;
    supabase.from('perfis').select('identidade_validada, identidade_pendente').eq('id', uid).single()
      .then(({ data }) => {
        setIdentValidada(data?.identidade_validada || false);
        setIdentPendente(data?.identidade_pendente || false);
      });
  }, [uid, role]); // eslint-disable-line

  // Assinatura / cancelamento (garantia de 7 dias)
  const ROLES_PAGANTES = ['top2', 'assessorado', 'clube', 'top2_anual', 'assessorado_anual', 'clube_anual'];
  const [planoPagoEm, setPlanoPagoEm] = useState(null);
  const [cancelModal, setCancelModal] = useState(false);
  const [cancelando, setCancelando] = useState(false);
  const [cancelMsg, setCancelMsg] = useState(null);

  useEffect(() => {
    if (!uid || !ROLES_PAGANTES.includes(role)) return;
    supabase.from('perfis').select('plano_pago_em').eq('id', uid).single()
      .then(({ data }) => setPlanoPagoEm(data?.plano_pago_em || null));
  }, [uid, role]); // eslint-disable-line

  // LEILÃO DE VEÍCULOS (20/10): assinatura de outra trilha — vigência e cancelamento próprios. Cancelar a
  // renovação só desliga o mandato de Veículos; o acesso segue até o fim do período já pago.
  const [veicAte, setVeicAte] = useState(null);
  const [veicPagoEm, setVeicPagoEm] = useState(null); // âncora da garantia de 7 dias da trilha Veículos
  const [veicMsg, setVeicMsg] = useState(null);
  const [veicCancelando, setVeicCancelando] = useState(false);
  useEffect(() => {
    if (!uid) return;
    supabase.from('perfis').select('acesso_veiculos_ate,veiculos_pago_em').eq('id', uid).maybeSingle()
      .then(({ data, error }) => { if (error) console.warn('[perfil] acesso a veículos:', error.message); setVeicAte(data?.acesso_veiculos_ate || null); setVeicPagoEm(data?.veiculos_pago_em || null); });
  }, [uid]);
  const veicNaGarantia = !!veicPagoEm && Date.now() - new Date(veicPagoEm).getTime() <= 7 * 864e5;
  // Um endpoint só para os dois casos e os dois gateways (api/garantia-cancelar.js, trilha 'veiculos'):
  // dentro de 7 dias da contratação reembolsa 100% e encerra o acesso; depois, só para a renovação.
  async function cancelarVeiculos() {
    if (emSuporte) { setVeicMsg({ ok: false, texto: 'Modo suporte: cancelamento desativado.' }); return; }
    if (veicNaGarantia && !window.confirm('Cancelar o Leilão de Veículos com reembolso de 100% (garantia de 7 dias)? O acesso ao leiloeiro e aos relatórios de veículos acaba agora.')) return;
    setVeicCancelando(true); setVeicMsg(null);
    try {
      const res = await apiCall('/api/garantia-cancelar', { method: 'POST', body: JSON.stringify({ trilha: 'veiculos' }) });
      const d = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(d.error || `Não foi possível cancelar agora (HTTP ${res.status}).`);
      setVeicMsg({ ok: !d.semAssinatura, texto: d.msg || 'Solicitação registrada.' });
      if (d.reembolso) setTimeout(() => window.location.reload(), 2500);
    } catch (e) { setVeicMsg({ ok: false, texto: e.message }); } finally { setVeicCancelando(false); }
  }


  const dentroGarantia = planoPagoEm && (Date.now() - new Date(planoPagoEm).getTime() <= 7 * 24 * 3600 * 1000);
  const diasRestantesGarantia = planoPagoEm ? Math.max(0, 7 - Math.floor((Date.now() - new Date(planoPagoEm).getTime()) / 86400000)) : 0;

  async function confirmarCancelamento() {
    if (emSuporte) { setCancelMsg({ ok: false, texto: 'Modo suporte: cancelamento desativado (agiria sobre a conta do admin).' }); return; }
    setCancelando(true); setCancelMsg(null);
    try {
      const res = await apiCall('/api/garantia-cancelar', { method: 'POST' });
      const d = await res.json();
      if (!res.ok) throw new Error(d.error || 'Erro ao cancelar.');
      setCancelMsg({ ok: true, texto: d.msg || 'Solicitação registrada.' });
      if (d.reembolso) setTimeout(() => window.location.reload(), 2500); // rebaixou o role
    } catch (e) {
      setCancelMsg({ ok: false, texto: e.message });
    } finally {
      setCancelando(false);
    }
  }

  const enviarSelfie = async (file) => {
    if (!file) return;
    setSelfieLoading(true); setSelfieMsg(null);
    try {
      // A leitura do arquivo é AGUARDADA (dataUrlDe) em vez de ficar num reader.onload
      // não-esperado — antes, uma rejeição dentro do onload (ex.: res.json() sobre um 500
      // em HTML) era não-tratada e o setSelfieLoading(false) nunca rodava → botão travado.
      const imagem = await dataUrlDe(file);
      const { data: { session } } = await supabase.auth.getSession();
      const res = await fetch('/api/validar-selfie', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${session?.access_token}` },
        body: JSON.stringify({ imagem }),
      });
      const json = await res.json().catch(() => ({}));
      // A persistência de identidade_validada/pendente é feita NO SERVIDOR (service key)
      // por /api/validar-selfie — o cliente só reflete o resultado.
      if (res.ok && json.ok) {
        setIdentValidada(true); setIdentPendente(false);
        setSelfieMsg({ ok: true, texto: 'Identidade verificada com sucesso!' });
      } else if (json.indisponivel) {
        // Serviço fora no momento: NÃO marca pendente (o servidor não persistiu nada).
        setSelfieMsg({ ok: false, texto: 'Verificação temporariamente indisponível. Tente novamente em instantes.' });
      } else {
        setIdentPendente(true);
        setSelfieMsg({ ok: false, texto: json.mensagem || 'Foto não aprovada. Nossa equipe irá revisar.' });
      }
    } catch {
      setSelfieMsg({ ok: false, texto: 'Erro ao enviar a foto. Tente novamente.' });
    } finally {
      setSelfieLoading(false);
    }
  };

  // Push notifications
  const [pushAtivo, setPushAtivo] = useState(false);
  const [pushSupport, setPushSupport] = useState(false);
  const [pushLoading, setPushLoading] = useState(false);
  const [pushMensagem, setPushMensagem] = useState(null);

  useEffect(() => {
    setPushSupport(pushSuportado());
    getSubscriptionAtiva().then(sub => setPushAtivo(!!sub));
  }, []);

  const togglePush = async () => {
    setPushLoading(true); setPushMensagem(null);
    try {
      const { data: { session } } = await supabase.auth.getSession();
      if (pushAtivo) {
        await desativarPush(session);
        setPushAtivo(false);
        setPushMensagem({ tipo: 'ok', texto: 'Notificações desativadas.' });
      } else {
        await ativarPush(session);
        setPushAtivo(true);
        setPushMensagem({ tipo: 'ok', texto: 'Notificações ativadas! Você receberá alertas de imóveis e novidades.' });
      }
    } catch (e) {
      setPushMensagem({ tipo: 'erro', texto: e.message });
    }
    setPushLoading(false);
  };

  // 2FA (TOTP) — só pra contas STAFF (admin/analista/advogado/consultor). Ver ROLES_STAFF.
  const [mfaFactors, setMfaFactors] = useState([]);
  const [mfaCarregando, setMfaCarregando] = useState(false);
  const [mfaInscrevendo, setMfaInscrevendo] = useState(false);
  const [mfaQr, setMfaQr] = useState('');
  const [mfaSecret, setMfaSecret] = useState('');
  const [mfaFactorId, setMfaFactorId] = useState('');
  const [mfaCodigo, setMfaCodigo] = useState('');
  const [mfaVerificando, setMfaVerificando] = useState(false);
  const [mfaDesativando, setMfaDesativando] = useState(false);
  const [mfaMsg, setMfaMsg] = useState(null);
  const mfaVerificado = mfaFactors.find(f => f.factor_type === 'totp' && f.status === 'verified');

  const carregarMfaFactors = async () => {
    // `data.all` traz verificados E não-verificados (`data.totp` só traz verificados — perderia
    // o fator "pendente" que `iniciarMfa` precisa achar para poder limpar e recomeçar).
    const { data, error } = await supabase.auth.mfa.listFactors();
    if (!error) setMfaFactors(data?.all || []);
  };

  useEffect(() => {
    if (!ROLES_STAFF.includes(role) || emSuporte) return;
    setMfaCarregando(true);
    carregarMfaFactors().finally(() => setMfaCarregando(false));
  }, [role, emSuporte]); // eslint-disable-line

  // Inicia o enrollment: gera o QR code. Se já existe um fator TOTP NÃO verificado de uma
  // tentativa anterior (abandonada no meio), o enroll novo falha com "already exists" — remove
  // o velho primeiro e tenta de novo, senão a pessoa fica travada sem conseguir recomeçar.
  const iniciarMfa = async () => {
    if (guardaSuporte(setMfaMsg)) return;
    setMfaMsg(null);
    setMfaInscrevendo(true);
    try {
      let { data, error } = await supabase.auth.mfa.enroll({ factorType: 'totp', friendlyName: `totp-${Date.now()}` });
      if (error) {
        const pendente = mfaFactors.find(f => f.factor_type === 'totp' && f.status === 'unverified');
        if (pendente) {
          await supabase.auth.mfa.unenroll({ factorId: pendente.id });
          ({ data, error } = await supabase.auth.mfa.enroll({ factorType: 'totp', friendlyName: `totp-${Date.now()}` }));
        }
        if (error) throw error;
      }
      setMfaFactorId(data.id);
      setMfaQr(data.totp.qr_code);
      setMfaSecret(data.totp.secret);
    } catch (e) {
      setMfaMsg({ tipo: 'erro', texto: e.message || 'Não consegui iniciar o 2FA. Tente de novo.' });
      setMfaInscrevendo(false);
    }
  };

  const confirmarMfa = async (e) => {
    e?.preventDefault();
    if (guardaSuporte(setMfaMsg)) return;
    setMfaVerificando(true);
    setMfaMsg(null);
    try {
      const { data: chal, error: eChal } = await supabase.auth.mfa.challenge({ factorId: mfaFactorId });
      if (eChal) throw eChal;
      const { error: eVer } = await supabase.auth.mfa.verify({ factorId: mfaFactorId, challengeId: chal.id, code: mfaCodigo.trim() });
      if (eVer) throw eVer;
      setMfaMsg({ tipo: 'sucesso', texto: '2FA ativado! Da próxima vez que entrar, vamos pedir o código do seu app autenticador.' });
      setMfaInscrevendo(false);
      setMfaQr(''); setMfaSecret(''); setMfaCodigo('');
      await carregarMfaFactors();
    } catch (e) {
      setMfaMsg({ tipo: 'erro', texto: e.message || 'Código inválido. Confira o app e tente de novo.' });
    } finally {
      setMfaVerificando(false);
    }
  };

  const desativarMfa = async () => {
    if (guardaSuporte(setMfaMsg)) return;
    if (!window.confirm('Desativar a autenticação de dois fatores desta conta?')) return;
    setMfaDesativando(true);
    setMfaMsg(null);
    try {
      const { error } = await supabase.auth.mfa.unenroll({ factorId: mfaVerificado.id });
      if (error) throw error;
      setMfaMsg({ tipo: 'sucesso', texto: '2FA desativado.' });
      await carregarMfaFactors();
    } catch (e) {
      setMfaMsg({ tipo: 'erro', texto: e.message || 'Não consegui desativar agora.' });
    } finally {
      setMfaDesativando(false);
    }
  };

  // LGPD states
  const [baixando, setBaixando] = useState(false);
  const [mostrarConfirmacaoExclusao, setMostrarConfirmacaoExclusao] = useState(false);
  const [confirmarExclusaoFinal, setConfirmarExclusaoFinal] = useState(false); // Explorador: passou da tela de retenção
  const [textoConfirmacao, setTextoConfirmacao] = useState('');
  const [excluindo, setExcluindo] = useState(false);
  const [lgpdErro, setLgpdErro] = useState(null);

  // CPF é mostrado mascarado (o valor cheio nunca vem para o navegador; a chave
  // de decifra fica só no backend). O próprio dono recebe a máscara.
  useEffect(() => {
    if (!uid) return;
    apiCall('/api/cpf-revelar', { method: 'POST', body: JSON.stringify({ ids: [uid] }) })
      .then(r => r.json()).then(d => setCpf(d?.cpfs?.[uid] || '')).catch(() => {});
  }, [uid]);

  // Carrega dados cadastrais (nome fixo + telefone/endereço/pix editáveis)
  useEffect(() => {
    if (!uid) return;
    supabase.from('perfis')
      .select('nome,telefone,chave_pix,endereco_cep,endereco_logradouro,endereco_numero,endereco_complemento,endereco_bairro,endereco_cidade,endereco_uf')
      .eq('id', uid).single()
      .then(({ data }) => {
        if (!data) return;
        const snap = {
          telefone: data.telefone || '',
          chavePix: data.chave_pix || '',
          end: {
            cep: data.endereco_cep || '', logradouro: data.endereco_logradouro || '',
            numero: data.endereco_numero || '', complemento: data.endereco_complemento || '',
            bairro: data.endereco_bairro || '', cidade: data.endereco_cidade || '', uf: data.endereco_uf || '',
          },
        };
        if (data.nome) setNome(data.nome);
        setTelefone(snap.telefone);
        setChavePix(snap.chavePix);
        setEnd(snap.end);
        setOriginal(snap);
      });
  }, [uid]);

  // Há alterações não salvas? (compara com o snapshot original)
  const dirty = !!original && (
    telefone !== original.telefone ||
    chavePix !== original.chavePix ||
    JSON.stringify(end) !== JSON.stringify(original.end) ||
    !!novaSenha || !!confirmarSenha
  );

  // Avisa antes de fechar/recarregar a aba com alterações pendentes.
  useEffect(() => {
    if (!dirty) return;
    const h = (e) => { e.preventDefault(); e.returnValue = ''; };
    window.addEventListener('beforeunload', h);
    return () => window.removeEventListener('beforeunload', h);
  }, [dirty]);

  // Navegação interna (botões desta tela) pede confirmação se houver alteração.
  const navGuard = (to) => {
    if (dirty && !window.confirm('Você tem alterações não salvas. Sair sem salvar?')) return;
    nav(to);
  };

  // CEP → preenche logradouro/bairro/cidade/UF (ViaCEP; falha silenciosa).
  const buscarCep = async (cepRaw) => {
    const cep = (cepRaw || '').replace(/\D/g, '');
    if (cep.length !== 8) return;
    setCepLoading(true);
    try {
      const r = await fetch(`https://viacep.com.br/ws/${cep}/json/`);
      const j = await r.json();
      if (!j.erro) setEnd(p => ({ ...p, cep, logradouro: j.logradouro || p.logradouro, bairro: j.bairro || p.bairro, cidade: j.localidade || p.cidade, uf: j.uf || p.uf }));
    } catch { /* CEP offline, usuário preenche manualmente */ }
    setCepLoading(false);
  };

  const cancelar = () => {
    if (!original) return;
    setTelefone(original.telefone);
    setChavePix(original.chavePix);
    setEnd({ ...original.end });
    setNovaSenha(''); setConfirmarSenha('');
    setMensagem(null);
  };

  // Comissões (apenas para papéis elegíveis) — saldo via API unificada /api/saque
  // Comissões/PIX: SÓ para a equipe com repasse (admin/consultor/analista/advogado).
  // Usa effectiveRole (não `role`) para que, durante o modo suporte/impersonate, os
  // blocos de comissão/PIX NÃO apareçam na tela de um cliente. Clientes nunca veem.
  // (Não gatear por comissao_afiliado_pct: a coluna tem DEFAULT 20, valeria p/ todos.)
  const temComissao = ROLES_COM_COMISSAO.includes(effectiveRole) || ROLES_PAGOS_CLIENTE.includes(effectiveRole);
  const ehParceiro = ROLES_PAGOS_CLIENTE.includes(effectiveRole); // cliente pagante → vê o relatório da rede
  const [relRede, setRelRede] = useState(null); // relatório do Programa de Parceiros (rede multinível)
  // E-mail do cliente visto no modo suporte, quando `impersonate` chegou sem ele (03/09): dois
  // dos três fluxos que abrem o modo suporte (atribuir arremate, abrir ficha do caso) nunca
  // carregam `email` no objeto — só o fluxo de busca de usuário (`verComo`) carrega. Em vez de
  // corrigir os N pontos de entrada (e o próximo que nascer), a TELA que precisa do dado busca
  // sozinha, uma vez, por um lookup leve e admin-only (ver /api/admin-usuario-360?email_de=).
  const [emailResolvidoSuporte, setEmailResolvidoSuporte] = useState(null);
  const [saldoSaque, setSaldoSaque] = useState(null);
  const [valorSaque, setValorSaque] = useState('');
  const [showSaqueForm, setShowSaqueForm] = useState(false);
  const [solicitandoSaque, setSolicitandoSaque] = useState(false);
  const [msgSaque, setMsgSaque] = useState(null);
  const [saqueManual, setSaqueManual] = useState(false); // 29/12: repasse só automático
  const [proximaLiberacao, setProximaLiberacao] = useState(null); // data do próximo dia 10 de pagamento
  const [faltandoSaque, setFaltandoSaque] = useState([]); // campos do cadastro que faltam p/ liberar saque
  const [pjPendente, setPjPendente] = useState(false);    // parceiro: PJ ainda não validada → saque bloqueado
  const [pj, setPj] = useState({ cnpj: '', razao_social: '', pj_chave_pix: '', pj_validada_em: null, pj_validada_via: null, identidade_validada: false, pj_revalidacao_pendente: false, pj_revalidacao_motivo: null });
  const [pjMsg, setPjMsg] = useState(null);
  const [savingPj, setSavingPj] = useState(false);
  const [verificandoPj, setVerificandoPj] = useState(false);
  const [kycBusy, setKycBusy] = useState(false);
  const [docBusy, setDocBusy] = useState(false);
  const [docFotos, setDocFotos] = useState({ frente: false, verso: false });
  const [docArquivo, setDocArquivo] = useState(false);
  // O que JÁ ESTÁ no acervo, lido do banco (não do que foi feito nesta aba).
  const [kycFeito, setKycFeito] = useState({ documento: false, verso: false, selfie: false });
  const [camAberta, setCamAberta] = useState(false);
  const maskCnpj = (v) => (v || '').replace(/\D/g, '').slice(0, 14)
    .replace(/(\d{2})(\d)/, '$1.$2').replace(/(\d{3})(\d)/, '$1.$2')
    .replace(/(\d{3})(\d)/, '$1/$2').replace(/(\d{4})(\d{1,2})$/, '$1-$2');

  // "sexta-feira, 18/07" — data calculada no servidor (fuso Bahia) e devolvida pela API.
  const fmtLiberacao = (iso) => {
    if (!iso) return null;
    try { return new Intl.DateTimeFormat('pt-BR', { day: '2-digit', month: '2-digit', year: 'numeric' }).format(new Date(iso)); }
    catch { return null; }
  };

  const carregarSaldo = async () => {
    // MODO SUPORTE (03/09): antes desistíamos de buscar (a sessão do admin devolvia o saldo
    // DELE — "R$ 74,88 aparecendo no suporte"). Agora `/api/saque` aceita `?ver_como=<uid>`,
    // autorizado só para admin/analista, e devolve o saldo do CLIENTE visto — ver o comentário
    // no handler. Modo suporte é só leitura; nunca chamamos POST/PATCH com este uid.
    try {
      const url = emSuporte ? `/api/saque?ver_como=${encodeURIComponent(uid)}` : '/api/saque';
      const res = await apiCall(url);
      const data = await res.json();
      if (res.ok) {
        setSaldoSaque(Number(data.saldo || 0));
        setSaqueManual(data.saque_manual === true);
        setProximaLiberacao(data.proxima_liberacao || null);
        setFaltandoSaque(Array.isArray(data.faltando) ? data.faltando : []);
        setPjPendente(!!data.pj_pendente);
      }
    } catch { /* ignora */ }
  };

  // Dados da empresa (PJ) + o que JÁ FOI ENTREGUE no KYC.
  // O segundo pedaço existe porque a tela pedia tudo de novo, sempre: o dono tinha enviado
  // documento frente e verso e mesmo assim via "envie o documento". Estado que a tela não lê
  // é estado que o usuário refaz à toa — e, pior, faz ele achar que o sistema perdeu o envio.
  const carregarPJ = async () => {
    try {
      const [{ data }, { data: docs }] = await Promise.all([
        supabase.from('perfis')
          .select('cnpj,razao_social,pj_chave_pix,pj_validada_em,pj_validada_via,identidade_validada,identidade_pendente,pj_revalidacao_pendente,pj_revalidacao_motivo')
          .eq('id', uid).maybeSingle(),
        supabase.from('usuario_docs').select('tipo').eq('user_id', uid).like('tipo', 'kyc%'),
      ]);
      if (data) setPj((p) => ({ ...p, ...data }));
      const tipos = new Set((docs || []).map((d) => d.tipo));
      setKycFeito({
        documento: tipos.has('kyc_documento_frente') || tipos.has('kyc_documento'),
        verso: tipos.has('kyc_documento_verso'),
        selfie: tipos.has('kyc_selfie'),
      });
    } catch { /* ignora */ }
  };

  // carregarPJ vale para QUEM VÊ O BLOCO — e o bloco passou a ser de todos (não existe
  // pagamento a pessoa física). Antes ficava preso ao `ehParceiro`, que é só cliente
  // pagante: para o admin, os campos de CNPJ apareciam VAZIOS mesmo com a empresa já
  // cadastrada e validada na Receita, como se nada tivesse sido salvo.
  useEffect(() => {
    if (!temComissao) return;
    carregarSaldo();
    carregarPJ();
  }, [temComissao, uid]); // eslint-disable-line

  // Ver "identidadeVisivel.js" no topo: e-mail do cliente é a única coisa que `impersonate`
  // pode chegar sem carregar. Busca uma vez, só quando falta e só em modo suporte.
  useEffect(() => {
    if (!emSuporte || !uid || impersonate?.email || emailResolvidoSuporte) return;
    let cancelado = false;
    (async () => {
      try {
        const res = await apiCall(`/api/admin-usuario-360?email_de=${encodeURIComponent(uid)}`);
        const data = await res.json();
        if (!cancelado && res.ok && data?.email) setEmailResolvidoSuporte(data.email);
      } catch { /* ignora — fica o marcador "não carregado" */ }
    })();
    return () => { cancelado = true; };
  }, [emSuporte, uid]); // eslint-disable-line

  // Relatório do Programa de Parceiros (rede multinível) — sintético + analítico.
  useEffect(() => {
    // relatorio_comissoes_rede usa auth.uid() (a rede do ADMIN) — não faz sentido no suporte.
    if (!ehParceiro || emSuporte) return;
    supabase.rpc('relatorio_comissoes_rede').then(({ data }) => { if (data && !data.erro) setRelRede(data); }).catch(() => {});
  }, [ehParceiro, uid]); // eslint-disable-line

  // Salva os dados da empresa (PJ). cnpj/razao/pix não são campos protegidos → update direto.
  async function salvarPJ() {
    if (guardaSuporte(setPjMsg)) return;
    // Mesma normalização/validação robusta do MinhaRede (dígitos Unicode "sósia" + DV de verdade).
    const cnpjDigits = limparCnpj(pj.cnpj);
    // MAPA no Cliente 360: recusa de CNPJ trava o saque e não deixava rastro. Só motivo/comprimento.
    if (cnpjDigits && cnpjDigits.length !== 14) { setPjMsg({ tipo: 'erro', texto: 'CNPJ incompleto — informe os 14 caracteres.' }); reportarErroCliente({ msg: `CNPJ recusado no cadastro de PJ (incompleto: ${cnpjDigits.length}/14 caracteres)`, url: typeof location !== 'undefined' ? location.href : '' }); return; }
    if (cnpjDigits && !cnpjValido(cnpjDigits)) { setPjMsg({ tipo: 'erro', texto: 'CNPJ inválido — confira os números digitados.' }); reportarErroCliente({ msg: 'CNPJ recusado no cadastro de PJ (dígito verificador inválido)', url: typeof location !== 'undefined' ? location.href : '' }); return; }
    setSavingPj(true); setPjMsg(null);
    try {
      const { error } = await supabase.from('perfis').update({
        cnpj: cnpjDigits || null, razao_social: pj.razao_social || null, pj_chave_pix: pj.pj_chave_pix || null,
        pj_dados_atualizados_em: new Date().toISOString(), // reseta o relógio de abandono (90d)
      }).eq('id', uid);
      if (error) throw error;
      carregarSaldo();
      // VERIFICA NA HORA (08/08, pedido do dono: "não precisa ter o botão de verificar na
      // Receita; ao clicar em salvar deve verificar e notificar automaticamente"). Botão que
      // o usuário PRECISA lembrar de apertar é passo que ele esquece — e sem a verificação o
      // saque fica bloqueado sem ele entender por quê. Salvar é o gatilho natural.
      setPjMsg({ tipo: 'aviso', texto: 'Dados salvos. Consultando o quadro societário na Receita…' });
      await verificarPJAuto({ silencioso: true });
    } catch (e) { setPjMsg({ tipo: 'erro', texto: e.message || 'Erro ao salvar.' }); }
    setSavingPj(false);
  }

  // Verificação automática (grátis): confere se o CPF consta no quadro societário do CNPJ (Receita).
  // `silencioso` = chamada logo após salvar; a mensagem de "consultando…" já está na tela.
  async function verificarPJAuto({ silencioso = false } = {}) {
    if (guardaSuporte(setPjMsg)) return;
    setVerificandoPj(true);
    if (!silencioso) setPjMsg(null);
    try {
      const r = await apiCall('/api/validar-pj-socio', { method: 'POST', body: JSON.stringify({}) });
      const d = await r.json().catch(() => ({}));
      // Sem checar r.ok, um 400 ("Cadastre o CNPJ da empresa primeiro." em d.error) caía no
      // fallback de "conferência manual" — orientação errada. Mostra a mensagem real.
      if (!r.ok) { setPjMsg({ tipo: 'erro', texto: d.error || d.motivo || 'Não foi possível verificar agora. Tente novamente.' }); }
      else if (d.matched) { setPjMsg({ tipo: 'sucesso', texto: '✓ Empresa validada — você consta no quadro societário.' }); carregarPJ(); carregarSaldo(); }
      else setPjMsg({ tipo: 'aviso', texto: d.motivo || 'Não foi possível confirmar automaticamente. Anexe o contrato social — a equipe fará a conferência.' });
    } catch { setPjMsg({ tipo: 'erro', texto: 'Erro na verificação. Tente novamente.' }); }
    setVerificandoPj(false);
  }

  // Armazena um arquivo no bucket privado 'documentos' + registra em usuario_docs (auditoria).
  const dataUrlDe = (file) => new Promise((resolve, reject) => { const fr = new FileReader(); fr.onload = () => resolve(fr.result); fr.onerror = reject; fr.readAsDataURL(file); });
  async function armazenarDoc(file, tipo, prefixo) {
    // Choke-point de TODO upload de KYC/documento: no suporte, para aqui (o upload é do
    // ADMIN — bucket pj/<admin> e usuario_docs do admin). Lança p/ o chamador exibir o motivo.
    if (emSuporte) throw new Error('Modo suporte: envio de documentos desativado.');
    const ext = ((file.name || '').split('.').pop() || 'jpg').toLowerCase();
    const path = `pj/${uid}/${prefixo}-${Date.now()}.${ext}`;
    const { error: upErr } = await supabase.storage.from('documentos').upload(path, file, { upsert: false });
    if (upErr) throw upErr;
    // Grava o PATH, de propósito (08/08): quem assina é o SERVIDOR, na hora, com a service key
    // (`assinarPathPrivado` em api/validar-selfie.js). A tentativa de `createSignedUrl` aqui era
    // vestigial — o cliente não tem permissão de assinar neste bucket, então ela SEMPRE falhava
    // com 400 e o handler global registrava o erro em `erros_cliente`. Ruído que escondia erro
    // de verdade, para obter algo que já não é usado.
    // Checa o insert: sem isso, uma falha (ex.: RLS) mostrava "documento recebido" mas o
    // servidor nunca via o doc → o KYC nunca concluía (selfie retornava falta_documento).
    const { error: insErr } = await supabase.from('usuario_docs').insert({ user_id: uid, tipo, nome: file.name || `${prefixo}.${ext}`, url: path, tamanho_kb: Math.round((file.size || 0) / 1024) });
    if (insErr) throw insErr;
  }

  // Upload do contrato social (evidência de sócio) → bucket privado 'documentos' + usuario_docs.
  async function uploadContratoSocial(file) {
    if (!file) return;
    setPjMsg(null);
    try {
      await armazenarDoc(file, 'pj_contrato_social', 'contrato-social');
      setPjMsg({ tipo: 'sucesso', texto: 'Contrato social anexado. A equipe usará na conferência.' });
    } catch (e) { setPjMsg({ tipo: 'erro', texto: e.message || 'Erro ao anexar o contrato.' }); }
  }

  // DOCUMENTO de identificação. Por FOTO: frente + verso (ex.: CNH/RG físico). Por ARQUIVO:
  // um único arquivo (ex.: CNH digital em PDF). Guardado no acervo (auditoria).
  async function enviarDocKYC(file, subtipo) {
    if (!file) return;
    setDocBusy(true); setPjMsg(null);
    try {
      const tipo = subtipo === 'arquivo' ? 'kyc_documento' : `kyc_documento_${subtipo}`;
      await armazenarDoc(file, tipo, `kyc-doc-${subtipo}`);
      if (subtipo === 'arquivo') setDocArquivo(true);
      else setDocFotos((d) => ({ ...d, [subtipo]: true }));
      setPjMsg({ tipo: 'sucesso', texto: subtipo === 'arquivo' ? 'Arquivo do documento recebido.' : `Foto do documento (${subtipo}) recebida.` });
    } catch (e) { setPjMsg({ tipo: 'erro', texto: e.message || 'Erro ao enviar o documento.' }); }
    setDocBusy(false);
  }

  // SELFIE do ROSTO — conclui o KYC. O servidor só marca identidade_validada se o DOCUMENTO
  // (frente/verso ou arquivo) já estiver enviado. Guarda a selfie p/ auditoria.
  async function enviarRostoKYC(file) {
    if (!file) return;
    setKycBusy(true); setPjMsg(null);
    try {
      // A SELFIE PRECISA SER GRAVADA (08/08). Antes, o upload era best-effort com catch
      // VAZIO e a resposta da API não era checada — então uma falha aqui virava a mensagem
      // "Selfie recebida, a equipe fará a conferência", que era mentira: nada tinha sido
      // guardado e nada tinha ido para revisão. Foi o que aconteceu com o dono: documento
      // frente e verso no acervo, selfie inexistente, identidade nem validada nem pendente,
      // e ele achando que tinha terminado. Sem a selfie no acervo a equipe não tem o que
      // conferir, então falhar aqui tem de PARAR o fluxo e dizer o motivo.
      try {
        await armazenarDoc(file, 'kyc_selfie', 'kyc-rosto');
      } catch (e) {
        setPjMsg({ tipo: 'erro', texto: `Não consegui guardar a selfie (${e?.message || 'falha no envio'}). Tente de novo — sem ela a verificação não conclui.` });
        setKycBusy(false);
        return;
      }
      const dataUrl = await dataUrlDe(file);
      const r = await apiCall('/api/validar-selfie', { method: 'POST', body: JSON.stringify({ imagem: dataUrl, tipo: 'rosto' }) });
      const d = await r.json().catch(() => ({}));
      // `.ok` CHECADO: um 4xx traz JSON sem `ok`/`pendente` e caía no ramo otimista.
      if (!r.ok) setPjMsg({ tipo: 'erro', texto: d.error || d.mensagem || 'A verificação falhou. Tente novamente em instantes.' });
      else if (d.ok) setPjMsg({ tipo: 'sucesso', texto: '✓ Identidade verificada.' });
      else if (d.pendente) setPjMsg({ tipo: 'aviso', texto: d.mensagem || 'Selfie recebida — a equipe fará a conferência.' });
      else setPjMsg({ tipo: 'erro', texto: d.mensagem || 'A selfie não foi aceita. Refaça a foto com o rosto bem visível.' });
      carregarPJ();
    } catch { setPjMsg({ tipo: 'erro', texto: 'Erro no envio da selfie.' }); }
    setKycBusy(false);
  }

  // O celular concluiu documento + selfie pelo QR. Igual ao modal do parceiro: o telefone só
  // entrega as fotos; a conferência é pedida por ESTA sessão, com a selfie já no acervo.
  async function concluirKycPeloCelular() {
    if (guardaSuporte(setPjMsg)) return;
    setDocFotos((d) => ({ ...d, frente: true }));
    setKycBusy(true); setPjMsg(null);
    try {
      const r = await apiCall('/api/validar-selfie', { method: 'POST', body: JSON.stringify({ tipo: 'rosto', selfie_do_acervo: true }) });
      const d = await r.json().catch(() => ({}));
      // `.ok` checado: sem isto, um 4xx caía no "Fotos recebidas — a equipe fará a
      // conferência", que anuncia uma revisão que ninguém registrou.
      if (!r.ok) setPjMsg({ tipo: 'erro', texto: d.error || d.mensagem || 'A verificação falhou. Tente novamente.' });
      else if (d.ok) setPjMsg({ tipo: 'sucesso', texto: '✓ Identidade verificada (fotos enviadas pelo celular).' });
      else if (d.pendente) setPjMsg({ tipo: 'aviso', texto: d.mensagem || 'Fotos recebidas — a equipe fará a conferência.' });
      else setPjMsg({ tipo: 'erro', texto: d.mensagem || 'As fotos não foram aceitas. Refaça pelo celular.' });
      carregarPJ();
    } catch { setPjMsg({ tipo: 'erro', texto: 'Recebi as fotos, mas a verificação falhou. Tente novamente.' }); }
    setKycBusy(false);
  }

  // CPF: só é digitado UMA vez. Grava cifrado (cpf-set) e passa a ser reusado em
  // pagamentos e saques. Depois de salvo, o campo vira somente-leitura (mascarado).
  const maskCpf = (v) => (v || '').replace(/\D/g, '').slice(0, 11)
    .replace(/(\d{3})(\d)/, '$1.$2').replace(/(\d{3})(\d)/, '$1.$2').replace(/(\d{3})(\d{1,2})$/, '$1-$2');
  async function salvarCpf() {
    if (guardaSuporte(setMsgCpf)) return;
    const digits = cpfInput.replace(/\D/g, '');
    if (digits.length !== 11) { setMsgCpf({ tipo: 'erro', texto: 'Informe um CPF válido (11 dígitos).' }); return; }
    setSalvandoCpf(true); setMsgCpf(null);
    try {
      const r = await apiCall('/api/cpf-set', { method: 'POST', body: JSON.stringify({ cpf: digits }) });
      const d = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(d.error || 'Não foi possível salvar o CPF.');
      // Re-lê o CPF mascarado e reavalia a habilitação de saque.
      apiCall('/api/cpf-revelar', { method: 'POST', body: JSON.stringify({ ids: [uid] }) })
        .then(rr => rr.json()).then(dd => setCpf(dd?.cpfs?.[uid] || '')).catch(() => {});
      if (temComissao) carregarSaldo();
      setCpfInput('');
      setMsgCpf({ tipo: 'sucesso', texto: 'CPF salvo! Será usado nos seus pagamentos e saques.' });
    } catch (e) {
      setMsgCpf({ tipo: 'erro', texto: e.message || 'Erro ao salvar o CPF.' });
    }
    setSalvandoCpf(false);
  }

  async function solicitarSaque() {
    if (guardaSuporte(setMsgSaque)) return;
    const valor = Number(valorSaque);
    if (!valor || valor <= 0) { setMsgSaque({ tipo: 'erro', texto: 'Informe um valor válido.' }); return; }
    setSolicitandoSaque(true);
    setMsgSaque(null);
    try {
      const res = await apiCall('/api/saque', { method: 'POST', body: JSON.stringify({ valor }) });
      const data = await res.json();
      if (res.ok) {
        if (data.em_validacao) {
          setMsgSaque({ tipo: 'sucesso', texto: 'Saque solicitado e enviado para conferência da equipe (validação da empresa). Você será avisado quando for liberado.' });
        } else {
          const lib = fmtLiberacao(proximaLiberacao);
          setMsgSaque({ tipo: 'sucesso', texto: `Saque solicitado! ${data.via === 'auto_qsa' ? 'Empresa validada automaticamente. ' : ''}Liberação ${lib ? `em ${lib}` : 'no próximo dia 10'}. Saldo restante: ${fmtBRL(data.saldo_restante)}` });
        }
        setValorSaque('');
        setShowSaqueForm(false);
        carregarSaldo();
        if (ehParceiro) carregarPJ();
      } else {
        setMsgSaque({ tipo: 'erro', texto: data.error || 'Erro ao solicitar saque.' });
      }
    } catch {
      setMsgSaque({ tipo: 'erro', texto: 'Erro ao solicitar saque.' });
    } finally {
      setSolicitandoSaque(false);
    }
  }

  async function salvar(e) {
    e?.preventDefault();
    setMensagem(null);
    if (guardaSuporte(setMensagem)) return;

    if (novaSenha && novaSenha !== confirmarSenha) {
      setMensagem({ tipo: 'erro', texto: 'As senhas não coincidem.' });
      return;
    }
    if (novaSenha && novaSenha.length < 6) {
      setMensagem({ tipo: 'erro', texto: 'A senha deve ter pelo menos 6 caracteres.' });
      return;
    }

    setSalvando(true);
    try {
      if (novaSenha) {
        const { error } = await supabase.auth.updateUser({ password: novaSenha });
        if (error) throw error;
      }

      // Endereço formatado (campo legado, usado em export/contratos que leem `endereco`).
      const enderecoFmt = [
        [end.logradouro, end.numero].filter(Boolean).join(', '),
        end.complemento, end.bairro,
        [end.cidade, end.uf].filter(Boolean).join(' - '),
        end.cep ? `CEP ${end.cep}` : '',
      ].filter(Boolean).join(' · ');

      const perfilUpdate = {
        telefone: telefone || null,
        endereco: enderecoFmt || null,
        endereco_cep: end.cep || null,
        endereco_logradouro: end.logradouro || null,
        endereco_numero: end.numero || null,
        endereco_complemento: end.complemento || null,
        endereco_bairro: end.bairro || null,
        endereco_cidade: end.cidade || null,
        endereco_uf: end.uf || null,
      };
      if (temComissao) perfilUpdate.chave_pix = chavePix || null;
      // Desliga a mesma flag de RedefinirSenha.jsx — definir a senha por AQUI também conta
      // como "resolvido" pro SenhaPendenteModal parar de pedir.
      if (novaSenha) perfilUpdate.senha_pendente = false;

      const { error: e2 } = await supabase.from('perfis').update(perfilUpdate).eq('id', uid);
      if (e2) throw e2;

      setNovaSenha('');
      setConfirmarSenha('');
      setOriginal({ telefone, chavePix, end: { ...end } });
      setMensagem({ tipo: 'sucesso', texto: 'Dados atualizados com sucesso!' });
      if (temComissao) carregarSaldo(); // reavalia o que falta p/ liberar o saque
    } catch (err) {
      setMensagem({ tipo: 'erro', texto: err.message || 'Erro ao salvar alterações.' });
    } finally {
      setSalvando(false);
    }
  }

  async function baixarDados() {
    if (emSuporte) { setLgpdErro('Modo suporte: visualização apenas — a exportação usa a conta do admin.'); return; }
    setBaixando(true);
    setLgpdErro(null);
    try {
      const res = await apiCall('/api/lgpd-exportar');
      // apiCall devolve o Response cru; JSON.stringify(Response) vira "{}" — o export LGPD
      // saía sempre vazio. Precisa ler o corpo (e falhar de verdade se não vier OK).
      if (!res.ok) throw new Error('falha_exportar');
      const dados = await res.json();
      const blob = new Blob([JSON.stringify(dados, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `meus-dados-bidpro-${new Date().toISOString().slice(0, 10)}.json`;
      a.click();
      URL.revokeObjectURL(url);
    } catch (err) {
      setLgpdErro('Erro ao exportar dados. Tente novamente.');
    } finally {
      setBaixando(false);
    }
  }

  async function excluirConta() {
    // TRAVA CRÍTICA: /api/lgpd-excluir usa a sessão do admin — no suporte apagaria a conta DO
    // ADMIN. Nunca no modo suporte.
    if (emSuporte) { setLgpdErro('Modo suporte: exclusão desativada (agiria sobre a conta do admin).'); return; }
    if (textoConfirmacao !== 'EXCLUIR') return;
    setExcluindo(true);
    setLgpdErro(null);
    try {
      // fetch NÃO lança em 4xx/5xx — sem checar res.ok, uma exclusão que falhou no
      // servidor ainda deslogava o usuário e o mandava pra home como se a conta (e a PII)
      // tivessem sido apagadas. Confirma o sucesso ANTES de deslogar.
      const res = await apiCall('/api/lgpd-excluir', { method: 'POST' });
      if (!res.ok) {
        const d = await res.json().catch(() => ({}));
        throw new Error(d.error || 'falha_excluir');
      }
      await supabase.auth.signOut();
      nav('/');
    } catch (err) {
      setLgpdErro('Erro ao excluir conta. Tente novamente.');
      setExcluindo(false);
    }
  }

  const roleLabel = ROLE_LABELS[role] || role || 'Explorador';
  const roleColor = ROLE_COLORS[role] || '#64748b';

  const inputStyle = {
    width: '100%',
    padding: '10px 14px',
    border: '1px solid #e2e8f0',
    borderRadius: 8,
    fontSize: 14,
    color: '#111111',
    background: 'white',
    outline: 'none',
    boxSizing: 'border-box',
  };

  const labelStyle = {
    display: 'block',
    fontSize: 13,
    fontWeight: 600,
    color: '#475569',
    marginBottom: 6,
  };

  const fieldStyle = {
    marginBottom: 20,
  };

  // ── Assinatura: posição do plano atual na hierarquia + planos acima/abaixo ──
  const planosCat = planosLive || PLANOS_STATIC;
  const baseRole = String(role || 'explorador').replace('_anual', '');
  const idxAtual = ORDEM_PLANOS.indexOf(baseRole); // -1 = papel operacional (equipe)
  const ehCliente = ROLES_CLIENTE.includes(role);
  const fmtPreco = (p) => {
    if (!p) return '';
    if (Number(p.preco) === 0) return 'Grátis';
    return `${p.precoLabel || ''}${p.periodicidade ? ' ' + p.periodicidade : ''}`;
  };
  const irCheckout = (key) => navGuard(`/checkout?plano=${key}`);

  // Abas visíveis: Investidor só para cliente; Parceiros só para quem recebe comissão.
  const TABS = [
    { id: 'assinatura', label: 'Assinatura', icon: CreditCard },
    { id: 'dados', label: 'Meus dados', icon: ShieldCheck },
    ...(ehCliente ? [{ id: 'investidor', label: 'Investidor', icon: BarChart2 }] : []),
    ...((temComissao || ehParceiro) ? [{ id: 'parceiros', label: 'Parceiros', icon: BarChart2 }] : []),
    { id: 'preferencias', label: 'Preferências', icon: Bell },
  ];
  const abaValida = TABS.some(t => t.id === aba) ? aba : 'assinatura';

  return (
    <div style={{ minHeight: '80vh', background: '#f1f5f9', padding: isMobile ? '24px 16px' : '40px 20px', fontFamily: "'Inter', sans-serif" }}>
      <div style={{ maxWidth: 560, margin: '0 auto' }}>
        {/* Header */}
        <div style={{ marginBottom: 18 }}>
          <h1 style={{ fontSize: isMobile ? 22 : 26, fontWeight: 900, color: '#111111', margin: 0 }}>Meu Perfil</h1>
          <p style={{ color: '#64748b', fontSize: 14, marginTop: 6 }}>Gerencie sua assinatura, seus dados e suas preferências</p>
        </div>

        {/* MODO SUPORTE: aviso de que a tela é só leitura da conta visualizada. As mutações
            estão travadas nos handlers (agiriam sobre a conta do admin logado). */}
        {emSuporte && (
          <div style={{ marginBottom: 16, background: '#fff7ed', border: '1px solid #fed7aa', color: '#9a3412', borderRadius: 12, padding: '12px 14px', fontSize: 13, fontWeight: 700 }}>
            👁️ Modo suporte — você está <strong>visualizando</strong> a conta de {impersonate?.nome || 'um cliente'}. As alterações estão desativadas; saia do modo suporte para editar.
          </div>
        )}

        {/* Sub-abas por funcionalidade */}
        <div style={{ display: 'flex', gap: 6, marginBottom: 22, overflowX: 'auto', paddingBottom: 4, WebkitOverflowScrolling: 'touch' }}>
          {TABS.map(t => {
            const on = abaValida === t.id;
            return (
              <button key={t.id} onClick={() => setAba(t.id)}
                style={{ display: 'flex', alignItems: 'center', gap: 6, padding: '8px 14px', borderRadius: 999, border: on ? '1px solid #0D63DB' : '1px solid #e2e8f0',
                  background: on ? '#0D63DB' : 'white', color: on ? 'white' : '#475569', fontSize: 13, fontWeight: 700, cursor: 'pointer', whiteSpace: 'nowrap', flexShrink: 0 }}>
                <t.icon size={14} /> {t.label}
              </button>
            );
          })}
        </div>

        {/* ═══ ABA: ASSINATURA ═══ */}
        {abaValida === 'assinatura' && (<>
        {/* Card Plano atual */}
        <div style={{ background: 'white', borderRadius: 14, padding: '16px 20px', marginBottom: 16, border: `1px solid ${roleColor}33`, display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap' }}>
          <div>
            <div style={{ fontSize: 12, color: '#64748b', fontWeight: 600, marginBottom: 4 }}>PLANO ATUAL</div>
            <span style={{
              display: 'inline-block',
              padding: '4px 12px',
              background: roleColor,
              color: 'white',
              borderRadius: 20,
              fontSize: 13,
              fontWeight: 700,
            }}>{roleLabel}</span>
            {ehCliente && idxAtual >= 0 && (
              <div style={{ fontSize: 12.5, color: '#64748b', marginTop: 8 }}>{fmtPreco(planosCat[baseRole])}</div>
            )}
          </div>
          {ROLES_PAGANTES.includes(role) && (
            <button
              onClick={() => { setCancelMsg(null); setCancelModal(true); }}
              style={{ padding: '6px 12px', background: 'transparent', color: '#64748b', border: '1px solid #e2e8f0', borderRadius: 8, fontSize: 12, fontWeight: 600, cursor: 'pointer', whiteSpace: 'nowrap' }}>
              {dentroGarantia ? 'Cancelar plano e reembolsar' : 'Cancelar plano'}
            </button>
          )}
        </div>

        {/* Quadro de mudança de plano: acima = upgrade · abaixo = downgrade */}
        {idxAtual >= 0 ? (
          <div style={{ marginBottom: 20 }}>
            <div style={{ fontSize: 13, fontWeight: 800, color: '#334155', marginBottom: 10 }}>Mudar de plano</div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              {ORDEM_PLANOS.map((key, idx) => {
                const p = planosCat[key] || PLANOS_STATIC[key];
                if (!p) return null;
                if (key !== 'explorador' && p.ativo === false) return null; // plano desativado no admin
                const ehAtual = idx === idxAtual;
                const acima = idx > idxAtual;
                const cor = ROLE_COLORS[key] || '#64748b';
                const nomeP = ROLE_LABELS[key] || p.nome || key;
                return (
                  <div key={key} style={{ background: 'white', border: `1px solid ${ehAtual ? cor : '#e2e8f0'}`, borderRadius: 12, padding: '14px 16px',
                    display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap', opacity: ehAtual ? 1 : 0.98 }}>
                    <div style={{ minWidth: 0 }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                        <span style={{ width: 9, height: 9, borderRadius: '50%', background: cor, flexShrink: 0 }} />
                        <span style={{ fontSize: 14, fontWeight: 800, color: '#111' }}>{nomeP}</span>
                        {ehAtual && <span style={{ fontSize: 10.5, fontWeight: 800, padding: '2px 8px', borderRadius: 999, background: `${cor}1a`, color: cor }}>ATUAL</span>}
                        {!ehAtual && <span style={{ fontSize: 10.5, fontWeight: 700, padding: '2px 8px', borderRadius: 999, background: acima ? '#eef2ff' : '#f8fafc', color: acima ? '#0D63DB' : '#94a3b8' }}>{acima ? 'Upgrade' : 'Downgrade'}</span>}
                      </div>
                      <div style={{ fontSize: 12.5, color: '#64748b', marginTop: 4 }}>{fmtPreco(p)}</div>
                    </div>
                    {ehAtual ? (
                      <span style={{ fontSize: 12, fontWeight: 700, color: cor, display: 'flex', alignItems: 'center', gap: 5 }}><Check size={14} /> Plano atual</span>
                    ) : key === 'explorador' ? (
                      ROLES_PAGANTES.includes(role) ? (
                        <button onClick={() => { setCancelMsg(null); setCancelModal(true); }}
                          style={{ padding: '9px 14px', background: 'white', color: '#64748b', border: '1px solid #e2e8f0', borderRadius: 9, fontSize: 12.5, fontWeight: 700, cursor: 'pointer', display: 'flex', alignItems: 'center', gap: 6, whiteSpace: 'nowrap' }}>
                          <ArrowDownCircle size={14} /> Voltar ao gratuito
                        </button>
                      ) : null
                    ) : (
                      <button onClick={() => irCheckout(key)}
                        style={{ padding: '9px 16px', background: acima ? cor : 'white', color: acima ? 'white' : cor, border: `1px solid ${cor}`, borderRadius: 9, fontSize: 12.5, fontWeight: 800, cursor: 'pointer', display: 'flex', alignItems: 'center', gap: 6, whiteSpace: 'nowrap' }}>
                        {acima ? <>Fazer upgrade <ArrowRight size={14} /></> : <>Mudar para este plano</>}
                      </button>
                    )}
                  </div>
                );
              })}
            </div>
            <div style={{ fontSize: 11, color: '#94a3b8', marginTop: 10, lineHeight: 1.5 }}>
              Upgrades entram em vigor no pagamento. Para descer de plano pago, fale com a nossa equipe pelo atendimento — cuidamos da transição e de qualquer ajuste proporcional.
            </div>
          </div>
        ) : (
          <div style={{ background: '#f8fafc', border: '1px solid #e2e8f0', borderRadius: 12, padding: '16px 18px', marginBottom: 20, fontSize: 13, color: '#475569', lineHeight: 1.6 }}>
            Sua conta é <strong>operacional</strong> (equipe BidPro), sem assinatura de cliente para gerenciar aqui.
          </div>
        )}
        </>)}

        {veicAte && (
          <div style={{ background: '#f0fdfa', border: '1px solid #99f6e4', borderRadius: 12, padding: '14px 18px', marginBottom: 20, fontSize: 13, color: '#134e4a', lineHeight: 1.6 }}>
            <div style={{ fontWeight: 800 }}>Leilão de Veículos</div>
            <div>{new Date(veicAte).getTime() > Date.now() - 3 * 864e5 ? 'Ativo' : 'Vencido'} até <strong>{new Date(veicAte).toLocaleDateString('pt-BR')}</strong>{new Date(veicAte).getTime() > Date.now() - 3 * 864e5 ? ' — renova sozinho ao fim do período.' : '.'}</div>
            {new Date(veicAte).getTime() > Date.now() - 3 * 864e5 && (
              <button onClick={cancelarVeiculos} disabled={veicCancelando}
                style={{ marginTop: 8, background: 'none', border: 'none', color: '#b91c1c', fontWeight: 700, cursor: 'pointer', padding: 0, fontSize: 12.5 }}>
                {veicCancelando ? 'Cancelando…' : veicNaGarantia ? 'Cancelar com reembolso total (garantia de 7 dias)' : 'Cancelar renovação do Leilão de Veículos'}
              </button>
            )}
            {veicMsg && <div style={{ marginTop: 6, fontSize: 12.5, color: veicMsg.ok ? '#15803d' : '#b91c1c' }}>{veicMsg.texto}</div>}
          </div>
        )}

        {/* Modal, cancelamento (garantia de 7 dias × renovação) */}
        {cancelModal && (
          <div onClick={() => !cancelando && setCancelModal(false)}
            style={{ position: 'fixed', inset: 0, background: 'rgba(15,23,42,0.5)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 1000, padding: 16 }}>
            <div onClick={e => e.stopPropagation()} style={{ background: 'white', borderRadius: 16, padding: 24, width: '100%', maxWidth: 460 }}>
              <div style={{ fontWeight: 800, fontSize: 16, color: '#111', marginBottom: 8 }}>
                {dentroGarantia ? 'Cancelar e receber reembolso' : 'Cancelar assinatura'}
              </div>
              {dentroGarantia ? (
                <p style={{ fontSize: 13.5, color: '#334155', lineHeight: 1.6, marginBottom: 16 }}>
                  Você está dentro da <strong>garantia de 7 dias</strong> ({diasRestantesGarantia} {diasRestantesGarantia === 1 ? 'dia restante' : 'dias restantes'}).
                  Ao confirmar, cancelamos sua assinatura e o <strong>reembolso de 100%</strong> do valor pago é processado, sem burocracia.
                  Seu acesso volta ao plano Explorador.
                </p>
              ) : (
                <p style={{ fontSize: 13.5, color: '#334155', lineHeight: 1.6, marginBottom: 16 }}>
                  Ao confirmar, cancelamos a <strong>renovação automática</strong>, você não será mais cobrado.
                  Seu acesso continua até o fim do período já pago. Não há reembolso fora da janela de 7 dias.
                </p>
              )}
              {cancelMsg && (
                <div style={{ fontSize: 13, fontWeight: 600, color: cancelMsg.ok ? '#16a34a' : '#dc2626', marginBottom: 12 }}>
                  {cancelMsg.ok ? '✓ ' : '✕ '}{cancelMsg.texto}
                </div>
              )}
              <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end' }}>
                <button onClick={() => setCancelModal(false)} disabled={cancelando}
                  style={{ padding: '9px 16px', background: '#f1f5f9', color: '#475569', border: 'none', borderRadius: 8, fontWeight: 700, fontSize: 13, cursor: 'pointer' }}>
                  {cancelMsg?.ok ? 'Fechar' : 'Voltar'}
                </button>
                {!cancelMsg?.ok && (
                  <button onClick={confirmarCancelamento} disabled={cancelando}
                    style={{ padding: '9px 16px', background: dentroGarantia ? '#059669' : '#dc2626', color: 'white', border: 'none', borderRadius: 8, fontWeight: 700, fontSize: 13, cursor: cancelando ? 'default' : 'pointer' }}>
                    {cancelando ? 'Processando…' : dentroGarantia ? 'Confirmar e reembolsar' : 'Confirmar cancelamento'}
                  </button>
                )}
              </div>
            </div>
          </div>
        )}

        {/* ═══ ABA: MEUS DADOS ═══ */}
        {abaValida === 'dados' && (<>
        {/* Validação de Identidade, assessorado e clube */}
        {ROLES_SELFIE.includes(role) && (
          <div style={{ background: identValidada ? '#f0fdf4' : '#fffbeb', borderRadius: 14, padding: '16px 20px', marginBottom: 20, border: `1px solid ${identValidada ? '#bbf7d0' : '#fde68a'}` }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 10 }}>
              <ShieldCheck size={18} color={identValidada ? '#16a34a' : '#d97706'} />
              <span style={{ fontWeight: 800, fontSize: 14, color: '#111' }}>Verificação de Identidade</span>
              {identValidada && <span style={{ fontSize: 11, fontWeight: 700, padding: '2px 8px', background: '#dcfce7', color: '#166534', borderRadius: 999 }}>✓ Verificado</span>}
              {identPendente && !identValidada && <span style={{ fontSize: 11, fontWeight: 700, padding: '2px 8px', background: '#fef9c3', color: '#92400e', borderRadius: 999 }}>Em revisão</span>}
            </div>
            {identValidada ? (
              <p style={{ fontSize: 13, color: '#166534', margin: 0 }}>Sua identidade foi verificada. Você está habilitado para participar de arrematações.</p>
            ) : identPendente ? (
              <p style={{ fontSize: 13, color: '#92400e', margin: 0 }}>Sua foto foi enviada e está em revisão pela nossa equipe. Em breve você receberá a confirmação.</p>
            ) : (
              <>
                <p style={{ fontSize: 13, color: '#78350f', margin: '0 0 12px' }}>Para garantir a segurança das transações, precisamos verificar sua identidade. Tire uma selfie segurando seu documento (RG ou CNH).</p>
                <input ref={selfieRef} type="file" accept="image/*" capture="user" style={{ display: 'none' }} onChange={e => enviarSelfie(e.target.files[0])} />
                <button
                  onClick={() => selfieRef.current?.click()}
                  disabled={selfieLoading}
                  style={{ display: 'flex', alignItems: 'center', gap: 7, padding: '9px 18px', background: '#d97706', color: 'white', border: 'none', borderRadius: 9, fontWeight: 700, fontSize: 13, cursor: selfieLoading ? 'not-allowed' : 'pointer', opacity: selfieLoading ? 0.7 : 1 }}>
                  <Camera size={15} /> {selfieLoading ? 'Verificando...' : 'Enviar selfie com documento'}
                </button>
              </>
            )}
            {selfieMsg && (
              <div style={{ marginTop: 10, fontSize: 13, color: selfieMsg.ok ? '#166534' : '#991b1b', fontWeight: 600 }}>
                {selfieMsg.ok ? '✓ ' : '✕ '}{selfieMsg.texto}
              </div>
            )}
          </div>
        )}

        </>)}

        {/* Link do e-mail (/perfil?responder=1, 23/10): abre o questionário em qualquer aba — tudo para
            quem não respondeu, só as de veículo para quem já respondeu. Salvou → o card recarrega. */}
        {responder && !emSuporte && <TriagemPerfil userId={uid} forcar onSalvo={() => setVersaoInvestidor(v => v + 1)} />}

        {/* ═══ ABA: INVESTIDOR ═══ */}
        {abaValida === 'investidor' && (
          <>
          {/* Perfil de investidor (editável) — direciona a recomendação por e-mail.
              Só para clientes; equipe (admin/analista/etc.) não recebe recomendação. */}
          {['explorador','top2','top2_anual','assessorado','assessorado_anual','clube','clube_anual'].includes(role) && (
            <PerfilInvestidorCard key={versaoInvestidor} userId={uid} isMobile={isMobile} readOnly={emSuporte} />
          )}
          </>
        )}

        {/* ═══ ABA: PARCEIROS ═══ */}
        {abaValida === 'parceiros' && (<>
        {/* Programa de Parceiros — relatório da rede (só cliente pagante) */}
        {ehParceiro && relRede && (
          <div style={{ background: 'white', borderRadius: 14, padding: '16px 20px', marginBottom: 20, border: '1px solid #e2e8f0' }}>
            <div style={{ fontSize: 12, color: '#64748b', fontWeight: 600, marginBottom: 12 }}>PROGRAMA DE PARCEIROS</div>
            {/* Sintético */}
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(120px,1fr))', gap: 10, marginBottom: 14 }}>
              {[
                { l: 'Total recebido', v: fmtBRL(relRede.total_recebido || 0), c: '#16a34a' },
                { l: 'Este mês', v: fmtBRL(relRede.mes_atual || 0), c: '#0D63DB' },
                { l: 'A liberar', v: fmtBRL(relRede.pendente || 0), c: '#d97706' },
                { l: 'Indicados', v: `${relRede.diretos || 0}`, c: '#111', sub: `${relRede.diretos_pagantes || 0} pagantes` },
              ].map((k) => (
                <div key={k.l} style={{ background: '#f8fafc', border: '1px solid #e2e8f0', borderRadius: 10, padding: '10px 12px', textAlign: 'center' }}>
                  <div style={{ fontSize: 10.5, color: '#64748b', fontWeight: 700, textTransform: 'uppercase' }}>{k.l}</div>
                  <div style={{ fontSize: 18, fontWeight: 900, color: k.c }}>{k.v}</div>
                  {k.sub && <div style={{ fontSize: 10, color: '#94a3b8' }}>{k.sub}</div>}
                </div>
              ))}
            </div>
            {/* Analítico por nível */}
            {Array.isArray(relRede.por_nivel) && relRede.por_nivel.length > 0 && (
              <div style={{ marginBottom: 12 }}>
                <div style={{ fontSize: 11.5, fontWeight: 800, color: '#334155', marginBottom: 6 }}>Por nível da rede</div>
                {relRede.por_nivel.map((n) => (
                  <div key={n.nivel} style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12, color: '#475569', padding: '4px 0', borderBottom: '1px solid #f1f5f9' }}>
                    <span>Nível {n.nivel} · {n.n} comissã{n.n === 1 ? 'o' : 'es'}</span>
                    <strong style={{ color: '#16a34a' }}>{fmtBRL(n.valor || 0)}</strong>
                  </div>
                ))}
              </div>
            )}
            {/* Últimas comissões */}
            {Array.isArray(relRede.ultimos) && relRede.ultimos.length > 0 && (
              <div>
                <div style={{ fontSize: 11.5, fontWeight: 800, color: '#334155', marginBottom: 6 }}>Últimas comissões</div>
                {relRede.ultimos.slice(0, 6).map((u, i) => (
                  <div key={i} style={{ display: 'flex', justifyContent: 'space-between', fontSize: 11.5, color: '#64748b', padding: '3px 0' }}>
                    <span>{new Date(u.data).toLocaleDateString('pt-BR')} · N{u.nivel} · {u.origem}</span>
                    <strong style={{ color: '#16a34a' }}>{fmtBRL(u.valor || 0)}</strong>
                  </div>
                ))}
              </div>
            )}
            {(!relRede.ultimos || relRede.ultimos.length === 0) && (
              <div style={{ fontSize: 12, color: '#94a3b8', lineHeight: 1.6 }}>
                Você ainda não tem comissões da rede. Compartilhe seu link de convite na tela inicial — quando um indicado assina um plano, você é recompensado.
              </div>
            )}
          </div>
        )}

        {/* Card Comissões (apenas para papéis com repasse) */}
        {temComissao && (
          <div style={{ background: 'white', borderRadius: 14, padding: '16px 20px', marginBottom: 20, border: '1px solid #e2e8f0' }}>
            <div style={{ fontSize: 12, color: '#64748b', fontWeight: 600, marginBottom: 12 }}>COMISSÕES E REPASSE</div>
            <div style={{ textAlign: 'center', marginBottom: 14 }}>
              <div style={{ fontSize: 11, color: '#0D63DB', fontWeight: 700 }}>SALDO A RECEBER</div>
              <div style={{ fontSize: 24, fontWeight: 900, color: '#111111' }}>
                {saldoSaque !== null ? fmtBRL(saldoSaque) : '—'}
              </div>
            </div>

            {/* Regras e prazos do saque — explícitos para o profissional entender */}
            <div style={{ background: '#f8fafc', border: '1px solid #e2e8f0', borderRadius: 10, padding: '12px 14px', marginBottom: 14 }}>
              <div style={{ fontSize: 12, fontWeight: 800, color: '#334155', marginBottom: 8 }}>{saqueManual ? 'Como funciona o saque' : 'Como funciona o repasse'}</div>
              {!saqueManual && <RepasseAutomatico temSaldo={saldoSaque > 0} />}
              {saqueManual && <ul style={{ margin: 0, paddingLeft: 16, fontSize: 12, color: '#475569', lineHeight: 1.7 }}>
                <li>Você pode solicitar saques <strong>quando quiser</strong> durante a semana (valores avulsos).</li>
                <li>Os pagamentos são feitos <strong>uma vez por mês, no dia 10</strong>, via PIX.</li>
                <li><strong>Corte no dia 10, 12h:</strong> pedidos até o meio-dia do dia 10 entram <strong>naquele dia 10</strong>; após o corte, no <strong>dia 10 do mês seguinte</strong>.</li>
                <li>O saque é pago na <strong>chave PIX da sua empresa</strong> (PJ da qual você é sócio), cadastrada no bloco Empresa abaixo.</li>
              </ul>}
              <AvisoSplitAsaas />
              {saqueManual && proximaLiberacao && (
                <div style={{ marginTop: 10, fontSize: 12, fontWeight: 700, color: '#0D63DB' }}>
                  📅 Próxima liberação: {fmtLiberacao(proximaLiberacao)}
                </div>
              )}
              {faltandoSaque.length === 0 ? (
                <div style={{ marginTop: 8, fontSize: 11.5, fontWeight: 700, color: '#16a34a' }}>✓ Cadastro completo.</div>
              ) : (
                <div style={{ marginTop: 8, background: '#fffbeb', border: '1px solid #fde68a', borderRadius: 8, padding: '8px 10px' }}>
                  <div style={{ fontSize: 11.5, fontWeight: 800, color: '#92400e', marginBottom: 4 }}>⚠ Complete seu cadastro para receber. Falta:</div>
                  <ul style={{ margin: 0, paddingLeft: 16, fontSize: 11.5, color: '#92400e', lineHeight: 1.6 }}>
                    {faltandoSaque.map(f => <li key={f}><strong>{f}</strong></li>)}
                  </ul>
                  <div style={{ fontSize: 11, color: '#a16207', marginTop: 4 }}>Telefone e CPF você preenche nos dados cadastrais; CNPJ, razão social e PIX da empresa, no bloco Empresa abaixo. Nome, se faltar, fale com o atendimento.</div>
                </div>
              )}
            </div>

            {/* SEM GATE POR PAPEL (08/08). Este bloco — CNPJ, razão social, PIX da empresa,
                verificação na Receita e contrato social — estava sob `ehParceiro`, que só
                cobre cliente PAGANTE. Resultado: a EQUIPE (admin, analista, advogado,
                consultor) nunca viu esta tela na vida, e o dono chegou a perguntar onde ela
                estava. Agora que não existe pagamento a pessoa física, todo mundo que recebe
                precisa cadastrar a empresa — logo, todo mundo que chega aqui vê o bloco. */}
            {(
              <div style={{ background: '#f8fafc', border: '1px solid #e2e8f0', borderRadius: 10, padding: '12px 14px', marginBottom: 14 }}>
                <div style={{ fontSize: 12, fontWeight: 800, color: '#334155', marginBottom: 8 }}>Empresa (PJ) e verificação — necessário para sacar</div>
                <div style={{ fontSize: 11.5, color: '#64748b', marginBottom: 8, lineHeight: 1.55 }}>
                  O pagamento é feito <strong>sempre para a conta de uma empresa da qual você é sócio</strong> — não há pagamento a pessoa física.
                  Informe o CNPJ e clique em <strong>“Verificar automaticamente (Receita)”</strong>: consultamos o quadro societário e, se o seu CPF constar lá, a liberação é imediata e você não precisa anexar nada.
                  O contrato social só é necessário quando a consulta automática não confirmar.
                </div>
                {pj.pj_revalidacao_pendente ? (
                  <div style={{ fontSize: 11.5, fontWeight: 700, color: '#b45309', background: '#fffbeb', border: '1px solid #fde68a', borderRadius: 8, padding: '8px 10px', marginBottom: 8 }}>
                    ⚠️ Revalidação necessária — {pj.pj_revalidacao_motivo || 'os dados da sua empresa divergiram na reconferência periódica'}. Atualize o CNPJ/razão social abaixo e clique em <strong>“Verificar automaticamente (Receita)”</strong> para liberar novos repasses. O saldo fica retido até lá.
                  </div>
                ) : pj.pj_validada_em ? (
                  <div style={{ fontSize: 11.5, fontWeight: 700, color: '#16a34a', marginBottom: 8 }}>✓ Empresa validada ({pj.pj_validada_via === 'auto_qsa' ? 'automática' : 'manual'}).</div>
                ) : pjPendente ? (
                  <div style={{ fontSize: 11.5, fontWeight: 700, color: '#b45309', marginBottom: 8 }}>⏳ Empresa ainda não validada — o saldo fica retido até a validação.</div>
                ) : null}

                <div style={{ fontSize: 11.5, fontWeight: 700, color: '#334155', marginBottom: 4 }}>1) Verificação de identidade</div>
                {pj.identidade_validada ? (
                  <span style={{ fontSize: 11.5, color: '#16a34a', fontWeight: 700 }}>✓ Identidade verificada</span>
                ) : (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                    {/* A TELA MOSTRA O QUE JÁ FOI ENTREGUE (08/08). Antes ela pedia tudo de
                        novo, sempre — o dono já tinha mandado documento frente e verso e
                        continuava lendo "envie o documento". Além do retrabalho, isso faz
                        parecer que o sistema perdeu o envio. Agora o que está no acervo vem
                        com ✓ e o que falta fica em destaque. */}
                    {kycFeito.selfie && !kycFeito.documento && (
                      <div style={{ fontSize: 11.5, color: '#b45309', fontWeight: 700 }}>Falta o documento de identificação.</div>
                    )}
                    <div style={{ fontSize: 11, color: '#64748b' }}>
                      a) Documento de identificação
                      {kycFeito.documento
                        ? <strong style={{ color: '#16a34a' }}> · ✓ recebido{kycFeito.verso ? ' (frente e verso)' : ''} — reenvie só se quiser trocar</strong>
                        : <> — por <strong>foto (frente e verso)</strong> ou anexe o <strong>arquivo</strong> (ex.: CNH digital)</>}
                    </div>
                    <div style={{ display: 'flex', gap: 14, alignItems: 'center', flexWrap: 'wrap', opacity: kycFeito.documento ? 0.55 : 1 }}>
                      <label style={{ fontSize: 11.5, color: docFotos.frente ? '#16a34a' : '#0D63DB', fontWeight: 700, cursor: 'pointer' }}>
                        📷 Foto frente{docFotos.frente ? ' ✓' : ''}
                        <input type="file" accept="image/*" capture="environment" style={{ display: 'none' }} disabled={docBusy} onChange={e => enviarDocKYC(e.target.files?.[0], 'frente')} />
                      </label>
                      <label style={{ fontSize: 11.5, color: docFotos.verso ? '#16a34a' : '#0D63DB', fontWeight: 700, cursor: 'pointer' }}>
                        📷 Foto verso{docFotos.verso ? ' ✓' : ''}
                        <input type="file" accept="image/*" capture="environment" style={{ display: 'none' }} disabled={docBusy} onChange={e => enviarDocKYC(e.target.files?.[0], 'verso')} />
                      </label>
                      <span style={{ fontSize: 11, color: '#94a3b8' }}>ou</span>
                      <label style={{ fontSize: 11.5, color: docArquivo ? '#16a34a' : '#0D63DB', fontWeight: 700, cursor: 'pointer' }}>
                        📎 Anexar arquivo{docArquivo ? ' ✓' : ''}
                        <input type="file" accept="image/*,application/pdf" style={{ display: 'none' }} disabled={docBusy} onChange={e => enviarDocKYC(e.target.files?.[0], 'arquivo')} />
                      </label>
                    </div>
                    {/* TRÊS CAMINHOS PARA A SELFIE (08/08, pedido do dono). Antes havia só
                        `capture="user"`: no celular abre a câmera, mas no COMPUTADOR o
                        atributo é ignorado e cai num seletor de arquivos sem aviso — quem
                        não tem webcam, ou já tem a foto pronta, ficava sem saída óbvia.
                        Agora: câmera, arquivo existente ou passar para o celular via QR. */}
                    <div style={{ fontSize: 11, color: kycFeito.documento && !kycFeito.selfie ? '#b45309' : '#64748b', marginTop: 4, fontWeight: kycFeito.documento && !kycFeito.selfie ? 700 : 400 }}>
                      b) Selfie do <strong>rosto</strong>
                      {kycFeito.selfie
                        ? <strong style={{ color: '#16a34a' }}> · ✓ recebida</strong>
                        : kycFeito.documento
                          ? ' — é só isto que falta. A IA compara o seu rosto com a foto do documento.'
                          : ' (conclui — envie o documento antes)'}
                    </div>
                    <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap', alignItems: 'center' }}>
                      {/* Botão de verdade, não `<input capture>`: no computador o `capture`
                          é ignorado e abre o seletor de arquivos. Aqui abre a webcam. */}
                      <CapturaCamera
                        aberto={camAberta}
                        onFechar={() => setCamAberta(false)}
                        onCapturar={(file) => { setCamAberta(false); enviarRostoKYC(file); }}
                        titulo="Tirar selfie do rosto" />
                      <button type="button" onClick={() => setCamAberta(true)} disabled={kycBusy}
                        style={{ background: 'none', border: 'none', padding: 0, fontSize: 11.5, color: '#0D63DB', fontWeight: 700, cursor: kycBusy ? 'default' : 'pointer', fontFamily: 'inherit' }}>
                        {kycBusy ? 'Enviando…' : '📷 Tirar agora (câmera)'}
                      </button>
                      <span style={{ fontSize: 11, color: '#94a3b8' }}>ou</span>
                      <label style={{ fontSize: 11.5, color: '#0D63DB', fontWeight: 700, cursor: kycBusy ? 'default' : 'pointer' }}>
                        📎 Escolher uma foto
                        <input type="file" accept="image/*" style={{ display: 'none' }} disabled={kycBusy} onChange={e => enviarRostoKYC(e.target.files?.[0])} />
                      </label>
                    </div>
                    {/* Mesmo desvio do modal do parceiro: no computador, o QR leva documento e
                        selfie para o celular. Não aparece quando já se está no telefone. */}
                    <div style={{ marginTop: 4 }}>
                      {/* O celular pede só o que FALTA (08/08). Com o documento já no
                          acervo, mandar o fluxo 'kyc' fazia o telefone pedir documento e
                          selfie de novo — retrabalho e a impressão de que o envio anterior
                          se perdeu. */}
                      <ContinuarNoCelular
                        fluxo={kycFeito.documento ? 'selfie' : 'kyc'}
                        compacto
                        rotulo={kycFeito.documento ? 'Tirar a selfie pelo celular (QR code)' : 'Fotografar pelo celular (QR code)'}
                        onConcluido={concluirKycPeloCelular} />
                    </div>
                  </div>
                )}

                <div style={{ fontSize: 11.5, fontWeight: 700, color: '#334155', margin: '10px 0 4px' }}>2) Dados da empresa (você deve ser sócio)</div>
                <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                  <input value={pj.cnpj || ''} onChange={e => setPj(p => ({ ...p, cnpj: maskCnpj(e.target.value) }))} placeholder="CNPJ" style={{ ...inputStyle, flex: 1, minWidth: 150 }} />
                  <input value={pj.razao_social || ''} onChange={e => setPj(p => ({ ...p, razao_social: e.target.value }))} placeholder="Razão social" style={{ ...inputStyle, flex: 1, minWidth: 150 }} />
                </div>
                <input value={pj.pj_chave_pix || ''} onChange={e => setPj(p => ({ ...p, pj_chave_pix: e.target.value }))} placeholder="Chave PIX da empresa (de preferência o CNPJ)" style={{ ...inputStyle, width: '100%', marginTop: 8 }} />
                {/* UM BOTÃO SÓ (08/08). Havia "Salvar empresa" e, ao lado, "Verificar
                    automaticamente (Receita)" — dois cliques para uma coisa só, e quem não
                    apertasse o segundo ficava com o saque bloqueado sem entender o motivo.
                    Salvar já dispara a consulta ao quadro societário e avisa o resultado. */}
                <div style={{ display: 'flex', gap: 8, marginTop: 8, flexWrap: 'wrap' }}>
                  <button onClick={salvarPJ} disabled={savingPj || verificandoPj} style={{ padding: '8px 16px', background: (savingPj || verificandoPj) ? '#64748b' : '#0D63DB', color: '#fff', border: 'none', borderRadius: 8, fontWeight: 700, fontSize: 12, cursor: (savingPj || verificandoPj) ? 'default' : 'pointer' }}>
                    {savingPj ? 'Salvando…' : verificandoPj ? 'Consultando a Receita…' : 'Salvar e verificar na Receita'}
                  </button>
                </div>

                {/* O contrato social só aparece quando a consulta automática NÃO confirmou —
                    pedir documento antes de tentar de graça é atrito à toa. */}
                {pj.cnpj && !pj.pj_validada_em && (
                  <>
                    <div style={{ fontSize: 11.5, fontWeight: 700, color: '#334155', margin: '10px 0 4px' }}>3) Contrato social — só se a consulta automática não confirmar</div>
                    <label style={{ fontSize: 11.5, color: '#0D63DB', fontWeight: 700, cursor: 'pointer' }}>
                      📎 Anexar contrato social
                      <input type="file" accept={ACEITA_DOCUMENTO} style={{ display: 'none' }} onChange={e => uploadContratoSocial(e.target.files?.[0])} />
                    </label>
                  </>
                )}

                {pj.pj_validada_em && (
                  <div style={{ fontSize: 11.5, fontWeight: 700, color: '#047857', background: '#ecfdf5', border: '1px solid #a7f3d0', borderRadius: 8, padding: '8px 10px', marginTop: 10 }}>
                    ✓ Empresa validada{pj.pj_validada_via === 'auto_qsa' ? ' pela consulta ao quadro societário da Receita' : ''} em {new Date(pj.pj_validada_em).toLocaleDateString('pt-BR')}. Nenhum documento é necessário.
                  </div>
                )}

                <div style={{ fontSize: 11, color: '#64748b', marginTop: 10, lineHeight: 1.6 }}>Ao salvar, consultamos o <strong>quadro societário na Receita</strong>. Se o seu CPF constar no CNPJ, a liberação é imediata e você não anexa nada.</div>
                {pjMsg && <div style={{ marginTop: 8, fontSize: 11.5, fontWeight: 700, color: pjMsg.tipo === 'sucesso' ? '#16a34a' : pjMsg.tipo === 'aviso' ? '#b45309' : '#dc2626' }}>{pjMsg.texto}</div>}
              </div>
            )}

            <div style={{ display: 'flex', gap: 10 }}>
              {saqueManual && <button onClick={() => { setShowSaqueForm(v => !v); setMsgSaque(null); }}
                disabled={!saldoSaque || saldoSaque <= 0 || faltandoSaque.length > 0}
                title={faltandoSaque.length > 0 ? `Complete o cadastro: falta ${faltandoSaque.join(', ')}` : undefined}
                style={{ flex: 1, padding: '9px', background: (saldoSaque > 0 && faltandoSaque.length === 0) ? '#0D63DB' : '#e2e8f0', color: (saldoSaque > 0 && faltandoSaque.length === 0) ? 'white' : '#94a3b8', border: 'none', borderRadius: 8, fontWeight: 700, fontSize: 13, cursor: (saldoSaque > 0 && faltandoSaque.length === 0) ? 'pointer' : 'default' }}>
                Solicitar saque
              </button>}
              <button onClick={() => navGuard('/comissoes')}
                style={{ flex: 1, padding: '9px', background: '#111111', color: 'white', border: 'none', borderRadius: 8, fontWeight: 700, fontSize: 13, cursor: 'pointer' }}>
                Ver extrato →
              </button>
            </div>

            {saqueManual && showSaqueForm && (
              <div style={{ marginTop: 14, paddingTop: 14, borderTop: '1px solid #f1f5f9' }}>
                <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
                  <input
                    type="number" min="1" step="0.01" value={valorSaque}
                    onChange={e => setValorSaque(e.target.value)}
                    placeholder={`Valor (máx. ${fmtBRL(saldoSaque)})`}
                    style={{ ...inputStyle, flex: 1, minWidth: 160 }}
                  />
                  <button onClick={solicitarSaque} disabled={solicitandoSaque}
                    style={{ padding: '9px 18px', background: '#0D63DB', color: 'white', border: 'none', borderRadius: 8, fontWeight: 700, fontSize: 13, cursor: 'pointer' }}>
                    {solicitandoSaque ? 'Enviando...' : 'Confirmar'}
                  </button>
                </div>
              </div>
            )}

            {msgSaque && (
              <div style={{ marginTop: 10, fontSize: 12, fontWeight: 600, color: msgSaque.tipo === 'sucesso' ? '#16a34a' : '#dc2626' }}>
                {msgSaque.tipo === 'sucesso' ? '✓ ' : '✕ '}{msgSaque.texto}
              </div>
            )}
          </div>
        )}
        {(!temComissao && !ehParceiro) && (
          <div style={{ background: '#f8fafc', border: '1px solid #e2e8f0', borderRadius: 12, padding: '16px 18px', fontSize: 13, color: '#475569', lineHeight: 1.6 }}>
            O <strong>Programa de Parceiros</strong> é liberado para assinantes pagantes. Assine um plano e compartilhe seu link de convite para começar a receber comissões da sua rede.
          </div>
        )}
        </>)}

        {/* ═══ ABA: MEUS DADOS (continuação: dados cadastrais) ═══ */}
        {abaValida === 'dados' && (<>
        {/* Dados cadastrais + endereço */}
        <div style={{ background: 'white', borderRadius: 14, padding: isMobile ? '20px 16px' : '28px 28px', border: '1px solid #e2e8f0' }}>
          <form onSubmit={salvar}>
            <div style={{ fontSize: 13, fontWeight: 700, color: '#334155', marginBottom: 16 }}>Dados cadastrais</div>

            {/* Nome (fixo) */}
            <div style={fieldStyle}>
              <label style={labelStyle}>Nome</label>
              <input type="text" value={nome} readOnly
                style={{ ...inputStyle, background: '#f8fafc', color: '#94a3b8', cursor: 'not-allowed' }} />
            </div>

            {/* Linha: E-mail + CPF (fixos) */}
            <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap' }}>
              <div style={{ ...fieldStyle, flex: 1, minWidth: 200 }}>
                <label style={labelStyle}>E-mail</label>
                <input type="email" value={emailVisivel(emailResolvidoSuporte ? { ...impersonate, email: emailResolvidoSuporte } : impersonate, user)} readOnly
                  style={{ ...inputStyle, background: '#f8fafc', color: '#94a3b8', cursor: 'not-allowed' }} />
              </div>
              <div style={{ ...fieldStyle, flex: 1, minWidth: 160 }}>
                <label style={labelStyle}>CPF</label>
                {cpf ? (
                  <input type="text" value={cpf} readOnly
                    style={{ ...inputStyle, background: '#f8fafc', color: '#94a3b8', cursor: 'not-allowed' }} />
                ) : (
                  <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
                    <input type="text" value={cpfInput} onChange={e => setCpfInput(maskCpf(e.target.value))}
                      placeholder="000.000.000-00" inputMode="numeric"
                      style={{ ...inputStyle, flex: 1, minWidth: 140 }} />
                    <button type="button" onClick={salvarCpf} disabled={salvandoCpf || cpfInput.replace(/\D/g, '').length !== 11}
                      style={{ padding: '9px 16px', background: cpfInput.replace(/\D/g, '').length === 11 ? '#111111' : '#e2e8f0', color: cpfInput.replace(/\D/g, '').length === 11 ? 'white' : '#94a3b8', border: 'none', borderRadius: 8, fontWeight: 700, fontSize: 13, cursor: cpfInput.replace(/\D/g, '').length === 11 ? 'pointer' : 'default' }}>
                      {salvandoCpf ? 'Salvando…' : 'Salvar CPF'}
                    </button>
                  </div>
                )}
                {msgCpf && <div style={{ fontSize: 11, marginTop: 4, fontWeight: 600, color: msgCpf.tipo === 'sucesso' ? '#16a34a' : '#dc2626' }}>{msgCpf.texto}</div>}
              </div>
            </div>
            <div style={{ fontSize: 11, color: '#94a3b8', marginTop: -12, marginBottom: 20 }}>
              {cpf
                ? 'Nome, e-mail e CPF não podem ser alterados aqui. Para corrigir, fale com o atendimento.'
                : 'Informe seu CPF uma única vez — ele fica salvo com segurança e é reusado nos pagamentos e saques. Nome e e-mail não mudam aqui.'}
            </div>

            {/* Telefone (editável) */}
            <div style={fieldStyle}>
              <label style={labelStyle}>Telefone</label>
              <input type="tel" value={telefone} onChange={e => setTelefone(e.target.value)}
                placeholder="(11) 90000-0000" style={inputStyle} />
            </div>

            {/* Endereço (editável) */}
            <div style={{ height: 1, background: '#f1f5f9', margin: '8px 0 18px' }} />
            <div style={{ display: 'flex', alignItems: 'center', gap: 7, marginBottom: 14 }}>
              <MapPin size={16} color="#0D63DB" />
              <span style={{ fontSize: 13, fontWeight: 700, color: '#334155' }}>Endereço do assinante</span>
            </div>
            <p style={{ fontSize: 12, color: '#64748b', margin: '0 0 16px', lineHeight: 1.5 }}>
              Usado para pré-filtrar a Busca pela sua cidade e nos contratos de assessoria / leilão clube, caso venham a ser gerados.
            </p>

            <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap' }}>
              <div style={{ ...fieldStyle, width: 160 }}>
                <label style={labelStyle}>CEP</label>
                <input type="text" value={end.cep} inputMode="numeric"
                  onChange={e => setEnd(p => ({ ...p, cep: e.target.value }))}
                  onBlur={e => buscarCep(e.target.value)}
                  placeholder="00000-000" style={inputStyle} />
                {cepLoading && <div style={{ fontSize: 11, color: '#0D63DB', marginTop: 4 }}>Buscando endereço…</div>}
              </div>
              <div style={{ ...fieldStyle, flex: 1, minWidth: 200 }}>
                <label style={labelStyle}>Logradouro</label>
                <input type="text" value={end.logradouro} onChange={e => setEnd(p => ({ ...p, logradouro: e.target.value }))}
                  placeholder="Rua / Avenida" style={inputStyle} />
              </div>
            </div>

            <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap' }}>
              <div style={{ ...fieldStyle, width: 120 }}>
                <label style={labelStyle}>Número</label>
                <input type="text" value={end.numero} onChange={e => setEnd(p => ({ ...p, numero: e.target.value }))}
                  placeholder="123" style={inputStyle} />
              </div>
              <div style={{ ...fieldStyle, flex: 1, minWidth: 180 }}>
                <label style={labelStyle}>Complemento</label>
                <input type="text" value={end.complemento} onChange={e => setEnd(p => ({ ...p, complemento: e.target.value }))}
                  placeholder="Apto, bloco… (opcional)" style={inputStyle} />
              </div>
            </div>

            <div style={fieldStyle}>
              <label style={labelStyle}>Bairro</label>
              <input type="text" value={end.bairro} onChange={e => setEnd(p => ({ ...p, bairro: e.target.value }))}
                placeholder="Bairro" style={inputStyle} />
            </div>

            <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap' }}>
              <div style={{ ...fieldStyle, flex: 1, minWidth: 200 }}>
                <label style={labelStyle}>Cidade</label>
                <input type="text" value={end.cidade} onChange={e => setEnd(p => ({ ...p, cidade: e.target.value }))}
                  placeholder="Cidade" style={inputStyle} />
              </div>
              <div style={{ ...fieldStyle, width: 110 }}>
                <label style={labelStyle}>UF</label>
                <select value={end.uf} onChange={e => setEnd(p => ({ ...p, uf: e.target.value }))} style={inputStyle}>
                  <option value="">—</option>
                  {ESTADOS_UF.map(uf => <option key={uf} value={uf}>{uf}</option>)}
                </select>
              </div>
            </div>

            {/* Chave PIX (apenas profissionais com comissão) */}
            {temComissao && (
              <div style={fieldStyle}>
                <label style={labelStyle}>Chave PIX para recebimento</label>
                <input type="text" value={chavePix} onChange={e => setChavePix(e.target.value)}
                  placeholder="CPF, CNPJ, e-mail, telefone ou chave aleatória" style={inputStyle} />
                <div style={{ fontSize: 11, color: '#94a3b8', marginTop: 4 }}>Contato pessoal. O saque de comissão é pago na chave PIX da EMPRESA (aba Parceiros).</div>
              </div>
            )}

            {/* 2FA — só pra conta STAFF (admin/analista/advogado/consultor). Achado da auditoria
                de 18/09: MFA zerado no projeto inteiro, e são essas contas que acessam as RPCs
                admin_* (cota, métricas financeiras, dado de cliente) só com senha. */}
            {ROLES_STAFF.includes(role) && !emSuporte && (
              <>
                <div style={{ height: 1, background: '#f1f5f9', margin: '8px 0 20px' }} />
                <div style={{ fontSize: 13, fontWeight: 700, color: '#334155', marginBottom: 4 }}>Autenticação de dois fatores (2FA)</div>
                <div style={{ fontSize: 12, color: '#64748b', marginBottom: 16 }}>
                  Sua conta tem acesso a dado financeiro e de cliente. 2FA exige um código do seu
                  celular além da senha pra entrar — protege mesmo se a senha vazar.
                </div>

                {mfaMsg && (
                  <div style={{
                    padding: '10px 14px', borderRadius: 8, marginBottom: 16, fontSize: 13, fontWeight: 600,
                    background: mfaMsg.tipo === 'sucesso' ? '#f0fdf4' : '#fef2f2',
                    color: mfaMsg.tipo === 'sucesso' ? '#16a34a' : '#dc2626',
                    border: `1px solid ${mfaMsg.tipo === 'sucesso' ? '#bbf7d0' : '#fecaca'}`,
                  }}>
                    {mfaMsg.tipo === 'sucesso' ? '✓ ' : '✕ '}{mfaMsg.texto}
                  </div>
                )}

                {mfaCarregando ? (
                  <div style={{ fontSize: 13, color: '#94a3b8', marginBottom: 20 }}>Carregando…</div>
                ) : mfaInscrevendo ? (
                  <div style={{ marginBottom: 20, padding: 16, background: '#f8fafc', borderRadius: 10, border: '1px solid #e2e8f0' }}>
                    <div style={{ fontSize: 13, color: '#334155', marginBottom: 12 }}>
                      1. Escaneie o QR code com seu app autenticador (Google Authenticator, Authy, etc.)
                    </div>
                    {mfaQr && (
                      <img src={mfaQr} alt="QR code do 2FA" width={180} height={180} style={{ display: 'block', margin: '0 auto 12px', borderRadius: 8, border: '1px solid #e2e8f0' }} />
                    )}
                    {mfaSecret && (
                      <div style={{ fontSize: 11, color: '#94a3b8', textAlign: 'center', marginBottom: 16, wordBreak: 'break-all' }}>
                        Não consegue escanear? Digite o código manualmente: <code style={{ fontWeight: 700, color: '#334155' }}>{mfaSecret}</code>
                      </div>
                    )}
                    <div style={{ fontSize: 13, color: '#334155', marginBottom: 8 }}>2. Digite o código de 6 dígitos gerado no app</div>
                    <form onSubmit={confirmarMfa} style={{ display: 'flex', gap: 8 }}>
                      <input type="text" inputMode="numeric" maxLength={6} value={mfaCodigo}
                        onChange={e => setMfaCodigo(e.target.value.replace(/\D/g, ''))}
                        placeholder="000000" style={{ ...inputStyle, flex: 1, textAlign: 'center', letterSpacing: 4, fontSize: 18 }} />
                      <button type="submit" disabled={mfaVerificando || mfaCodigo.length !== 6}
                        style={{
                          padding: '0 20px', background: (mfaVerificando || mfaCodigo.length !== 6) ? '#94a3b8' : '#111111',
                          color: 'white', border: 'none', borderRadius: 10, fontSize: 14, fontWeight: 700,
                          cursor: (mfaVerificando || mfaCodigo.length !== 6) ? 'not-allowed' : 'pointer',
                        }}>
                        {mfaVerificando ? 'Confirmando…' : 'Confirmar'}
                      </button>
                    </form>
                    <button type="button" onClick={() => { setMfaInscrevendo(false); setMfaQr(''); setMfaSecret(''); setMfaCodigo(''); setMfaMsg(null); }}
                      style={{ marginTop: 10, background: 'none', border: 'none', color: '#94a3b8', fontSize: 12, cursor: 'pointer', textDecoration: 'underline' }}>
                      Cancelar
                    </button>
                  </div>
                ) : mfaVerificado ? (
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, marginBottom: 20, padding: '12px 16px', background: '#f0fdf4', borderRadius: 10, border: '1px solid #bbf7d0' }}>
                    <span style={{ fontSize: 13, fontWeight: 700, color: '#16a34a' }}>✓ 2FA ativo nesta conta</span>
                    <button type="button" onClick={desativarMfa} disabled={mfaDesativando}
                      style={{ background: 'none', border: '1px solid #fecaca', color: '#dc2626', borderRadius: 8, padding: '6px 12px', fontSize: 12, fontWeight: 700, cursor: mfaDesativando ? 'not-allowed' : 'pointer' }}>
                      {mfaDesativando ? 'Desativando…' : 'Desativar'}
                    </button>
                  </div>
                ) : (
                  <button type="button" onClick={iniciarMfa} disabled={mfaInscrevendo}
                    style={{ marginBottom: 20, padding: '10px 18px', background: 'white', color: '#111111', border: '1px solid #111111', borderRadius: 10, fontSize: 13, fontWeight: 700, cursor: 'pointer' }}>
                    Ativar autenticação de dois fatores
                  </button>
                )}
              </>
            )}

            {/* Separador senha */}
            <div style={{ height: 1, background: '#f1f5f9', margin: '8px 0 20px' }} />
            <div style={{ fontSize: 13, fontWeight: 700, color: '#334155', marginBottom: 16 }}>Alterar senha (opcional)</div>

            <div style={fieldStyle}>
              <label style={labelStyle}>Nova senha</label>
              <input type="password" value={novaSenha} onChange={e => setNovaSenha(e.target.value)}
                placeholder="Mínimo 6 caracteres" style={inputStyle} />
            </div>
            <div style={fieldStyle}>
              <label style={labelStyle}>Confirmar nova senha</label>
              <input type="password" value={confirmarSenha} onChange={e => setConfirmarSenha(e.target.value)}
                placeholder="Repita a nova senha" style={inputStyle} />
            </div>

            {/* Feedback */}
            {mensagem && (
              <div style={{
                padding: '10px 14px', borderRadius: 8, marginBottom: 16, fontSize: 13, fontWeight: 600,
                background: mensagem.tipo === 'sucesso' ? '#f0fdf4' : '#fef2f2',
                color: mensagem.tipo === 'sucesso' ? '#16a34a' : '#dc2626',
                border: `1px solid ${mensagem.tipo === 'sucesso' ? '#bbf7d0' : '#fecaca'}`,
              }}>
                {mensagem.tipo === 'sucesso' ? '✓ ' : '✕ '}{mensagem.texto}
              </div>
            )}

            {/* Salvar / Cancelar */}
            <div style={{ display: 'flex', gap: 10 }}>
              <button type="submit" disabled={salvando || !dirty}
                style={{
                  flex: 1, padding: '12px', background: (salvando || !dirty) ? '#94a3b8' : '#111111', color: 'white',
                  border: 'none', borderRadius: 10, fontSize: 15, fontWeight: 700, cursor: (salvando || !dirty) ? 'not-allowed' : 'pointer',
                }}>
                {salvando ? 'Salvando...' : dirty ? 'Salvar alterações' : 'Tudo salvo'}
              </button>
              {dirty && (
                <button type="button" onClick={cancelar} disabled={salvando}
                  style={{ padding: '12px 20px', background: 'white', color: '#475569', border: '1px solid #e2e8f0', borderRadius: 10, fontSize: 15, fontWeight: 700, cursor: 'pointer' }}>
                  Cancelar
                </button>
              )}
            </div>
          </form>
        </div>
        </>)}

        {/* ═══ ABA: PREFERÊNCIAS ═══ */}
        {abaValida === 'preferencias' && (<>
        {/* Seção Push Notifications */}
        {pushSupport && (
          <div style={{ background: 'white', borderRadius: 14, padding: 24, marginTop: 24, border: '1px solid #e2e8f0' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 6 }}>
              {pushAtivo ? <Bell size={18} color="#0D63DB" /> : <BellOff size={18} color="#94a3b8" />}
              <div style={{ fontSize: 15, fontWeight: 700, color: '#111111' }}>Notificações Push</div>
            </div>
            <p style={{ fontSize: 13, color: '#64748b', margin: '0 0 16px' }}>
              Receba alertas de novos imóveis, atualizações dos seus casos e avisos importantes diretamente no seu navegador, mesmo com o site fechado.
            </p>
            {pushMensagem && (
              <div style={{ padding: '10px 14px', borderRadius: 8, marginBottom: 12, fontSize: 13, background: pushMensagem.tipo === 'ok' ? '#f0fdf4' : '#fef2f2', color: pushMensagem.tipo === 'ok' ? '#16a34a' : '#dc2626', border: `1px solid ${pushMensagem.tipo === 'ok' ? '#bbf7d0' : '#fca5a5'}` }}>
                {pushMensagem.texto}
              </div>
            )}
            <button onClick={togglePush} disabled={pushLoading}
              style={{ padding: '10px 20px', background: pushAtivo ? '#f1f5f9' : '#0D63DB', color: pushAtivo ? '#475569' : 'white', border: pushAtivo ? '1px solid #e2e8f0' : 'none', borderRadius: 9, fontWeight: 700, fontSize: 13, cursor: 'pointer', display: 'flex', alignItems: 'center', gap: 8 }}>
              {pushLoading ? 'Aguarde...' : pushAtivo ? <><BellOff size={14} /> Desativar notificações</> : <><Bell size={14} /> Ativar notificações</>}
            </button>
          </div>
        )}

        {/* Seção LGPD */}
        <div style={{ background: 'white', borderRadius: 14, padding: 24, marginTop: 24, border: '1px solid #e2e8f0' }}>
          <div style={{ fontSize: 15, fontWeight: 700, color: '#111111', marginBottom: 6 }}>Seus Dados (LGPD)</div>
          <p style={{ fontSize: 13, color: '#64748b', margin: '0 0 16px' }}>
            Em conformidade com a Lei Geral de Proteção de Dados (Lei nº 13.709/2018), você pode exportar uma cópia de todos os seus dados pessoais ou solicitar a exclusão da sua conta.
          </p>

          {lgpdErro && (
            <div style={{ padding: '10px 14px', borderRadius: 8, marginBottom: 14, fontSize: 13, fontWeight: 600, background: '#fef2f2', color: '#dc2626', border: '1px solid #fecaca' }}>
              {lgpdErro}
            </div>
          )}

          {ROLES_PAGANTES.includes(role) && (
            <div style={{ background: '#f0fdf4', border: '1px solid #bbf7d0', borderRadius: 10, padding: '12px 14px', marginBottom: 14 }}>
              <div style={{ fontSize: 13, color: '#166534', lineHeight: 1.6 }}>
                Só quer <strong>parar de pagar</strong>? Você não precisa excluir a conta — use <strong>“Cancelar assinatura paga”</strong> abaixo e continue como <strong>Explorador</strong> (gratuito), mantendo seu histórico e análises.
              </div>
            </div>
          )}
          <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap', marginBottom: mostrarConfirmacaoExclusao ? 16 : 0 }}>
            <button
              onClick={baixarDados}
              disabled={baixando}
              style={{
                padding: '10px 18px',
                background: 'white',
                color: '#0D63DB',
                border: '1px solid #0D63DB',
                borderRadius: 8,
                fontSize: 13,
                fontWeight: 700,
                cursor: baixando ? 'not-allowed' : 'pointer',
                opacity: baixando ? 0.7 : 1,
              }}>
              {baixando ? 'Exportando...' : 'Baixar meus dados'}
            </button>
            <button
              onClick={() => {
                // Pagante: a ação primária é CANCELAR A ASSINATURA (vira Explorador, mantém a
                // conta). A exclusão total (LGPD) fica disponível depois, já como Explorador.
                if (ROLES_PAGANTES.includes(role)) { setCancelMsg(null); setCancelModal(true); }
                else { setMostrarConfirmacaoExclusao(v => !v); setTextoConfirmacao(''); setConfirmarExclusaoFinal(false); setLgpdErro(null); }
              }}
              style={{
                padding: '10px 18px',
                background: 'white',
                color: '#dc2626',
                border: '1px solid #fca5a5',
                borderRadius: 8,
                fontSize: 13,
                fontWeight: 700,
                cursor: 'pointer',
              }}>
              {ROLES_PAGANTES.includes(role) ? 'Cancelar assinatura paga' : 'Excluir minha conta'}
            </button>
          </div>

          {mostrarConfirmacaoExclusao && (
            ROLES_PAGANTES.includes(role) ? (
              /* PAGANTE: dificulta a exclusão — precisa cancelar o plano antes (vira Explorador) */
              <div style={{ background: '#fffbeb', border: '1px solid #fde68a', borderRadius: 8, padding: 16 }}>
                <div style={{ fontSize: 13, fontWeight: 700, color: '#92400e', marginBottom: 6 }}>Cancele seu plano antes de excluir</div>
                <p style={{ fontSize: 12.5, color: '#a16207', margin: '0 0 12px', lineHeight: 1.6 }}>
                  Você tem um plano ativo. Antes de excluir, <strong>cancele o plano e volte ao Explorador (gratuito)</strong> — sem cobrança, mantendo sua conta, histórico e análises. Na maioria das vezes é tudo o que você precisa.
                </p>
                <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
                  <button onClick={() => { setMostrarConfirmacaoExclusao(false); setCancelMsg(null); setCancelModal(true); }}
                    style={{ padding: '9px 18px', background: '#059669', color: 'white', border: 'none', borderRadius: 8, fontSize: 13, fontWeight: 700, cursor: 'pointer' }}>
                    Cancelar plano (continuar como Explorador)
                  </button>
                  <button onClick={() => setMostrarConfirmacaoExclusao(false)}
                    style={{ padding: '9px 18px', background: 'white', color: '#64748b', border: '1px solid #e2e8f0', borderRadius: 8, fontSize: 13, fontWeight: 700, cursor: 'pointer' }}>
                    Voltar
                  </button>
                </div>
              </div>
            ) : !confirmarExclusaoFinal ? (
              /* EXPLORADOR (gratuito): tela de retenção com gatilho forte para NÃO excluir */
              <div style={{ background: '#eff6ff', border: '1px solid #bfdbfe', borderRadius: 10, padding: 18 }}>
                <div style={{ fontSize: 15, fontWeight: 800, color: '#084BA6', marginBottom: 6 }}>Espere — sua conta é gratuita 🎯</div>
                <p style={{ fontSize: 13, color: '#1e3a8a', margin: '0 0 14px', lineHeight: 1.65 }}>
                  Não há <strong>nenhuma cobrança</strong>. Mantendo sua conta (custo R$ 0), você continua acompanhando as <strong>oportunidades de leilão nas suas regiões de interesse</strong> — suas buscas salvas seguem te avisando quando surgir um bom imóvel. É assim que muita gente encontra o negócio que transforma o patrimônio.
                </p>
                <button onClick={() => { setMostrarConfirmacaoExclusao(false); setConfirmarExclusaoFinal(false); }}
                  style={{ padding: '12px 22px', background: '#0D63DB', color: 'white', border: 'none', borderRadius: 10, fontSize: 14, fontWeight: 800, cursor: 'pointer', width: '100%', marginBottom: 12 }}>
                  Quero manter minha conta gratuita
                </button>
                <button onClick={() => setConfirmarExclusaoFinal(true)}
                  style={{ background: 'none', border: 'none', color: '#94a3b8', fontSize: 12, fontWeight: 600, cursor: 'pointer', textDecoration: 'underline', padding: 0, lineHeight: 1.5, textAlign: 'left' }}>
                  Não tenho interesse em aumentar meu patrimônio com leilão. Quero excluir minha conta
                </button>
              </div>
            ) : (
              /* Confirmação final da exclusão (anonimização) */
              <div style={{ background: '#fef2f2', border: '1px solid #fca5a5', borderRadius: 8, padding: 16 }}>
                <div style={{ fontSize: 13, fontWeight: 700, color: '#991b1b', marginBottom: 8 }}>Tem certeza? Esta ação é irreversível.</div>
                <p style={{ fontSize: 12, color: '#7f1d1d', margin: '0 0 12px', lineHeight: 1.6 }}>
                  Seus dados pessoais serão anonimizados. Registros financeiros são mantidos por 5 anos por obrigação legal. Você será desconectado imediatamente.
                </p>
                <div style={{ marginBottom: 10 }}>
                  <label style={{ display: 'block', fontSize: 12, fontWeight: 700, color: '#991b1b', marginBottom: 6 }}>
                    Digite <strong>EXCLUIR</strong> para confirmar:
                  </label>
                  <input
                    type="text"
                    value={textoConfirmacao}
                    onChange={e => setTextoConfirmacao(e.target.value)}
                    placeholder="EXCLUIR"
                    style={{ padding: '8px 12px', border: '1px solid #fca5a5', borderRadius: 6, fontSize: 13, width: '100%', boxSizing: 'border-box', outline: 'none' }}
                  />
                </div>
                <div style={{ display: 'flex', gap: 10 }}>
                  <button
                    onClick={excluirConta}
                    disabled={textoConfirmacao !== 'EXCLUIR' || excluindo}
                    style={{
                      padding: '9px 18px',
                      background: textoConfirmacao === 'EXCLUIR' ? '#dc2626' : '#94a3b8',
                      color: 'white',
                      border: 'none',
                      borderRadius: 8,
                      fontSize: 13,
                      fontWeight: 700,
                      cursor: textoConfirmacao === 'EXCLUIR' && !excluindo ? 'pointer' : 'not-allowed',
                    }}>
                    {excluindo ? 'Excluindo...' : 'Confirmar exclusão'}
                  </button>
                  <button
                    onClick={() => { setMostrarConfirmacaoExclusao(false); setConfirmarExclusaoFinal(false); setTextoConfirmacao(''); }}
                    style={{ padding: '9px 18px', background: 'white', color: '#64748b', border: '1px solid #e2e8f0', borderRadius: 8, fontSize: 13, fontWeight: 700, cursor: 'pointer' }}>
                    Voltar
                  </button>
                </div>
              </div>
            )
          )}
        </div>
        </>)}
      </div>

      {/* Barra fixa: alterações não salvas */}
      {dirty && (
        <div style={{ position: 'fixed', left: 0, right: 0, bottom: 0, zIndex: 50, background: '#111111', color: 'white', padding: isMobile ? '12px 16px' : '14px 24px', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 14, flexWrap: 'wrap', boxShadow: '0 -4px 16px rgba(0,0,0,0.18)' }}>
          <span style={{ fontSize: 13, fontWeight: 600 }}>Você tem alterações não salvas.</span>
          <div style={{ display: 'flex', gap: 10 }}>
            <button onClick={salvar} disabled={salvando}
              style={{ padding: '8px 18px', background: '#0D63DB', color: 'white', border: 'none', borderRadius: 8, fontWeight: 700, fontSize: 13, cursor: salvando ? 'not-allowed' : 'pointer' }}>
              {salvando ? 'Salvando...' : 'Salvar'}
            </button>
            <button onClick={cancelar} disabled={salvando}
              style={{ padding: '8px 18px', background: 'transparent', color: 'white', border: '1px solid #475569', borderRadius: 8, fontWeight: 700, fontSize: 13, cursor: 'pointer' }}>
              Cancelar
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
