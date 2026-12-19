import React, { useState, useEffect, useRef, useCallback } from 'react';
import { validarNome, normalizarNome } from '../lib/nome.js';
import { validarTelefone } from '../lib/telefone.js';
import { senhaForte, MSG_SENHA_FRACA } from '../lib/senha.js';
import { useParams, useNavigate } from 'react-router-dom';
import { supabase } from '../utils/supabase';
import { useCaptcha } from '../hooks/useCaptcha.jsx'; // #234: sem captchaToken o Supabase recusa login/cadastro
import { CheckCircle2, ArrowRight, Loader2, AlertCircle, Eye, EyeOff, Camera, Upload, RefreshCw } from 'lucide-react';
import { apiCall } from '../utils/apiCall';
import { useAuth } from '../contexts/AuthContext';
import { salvarConvite, lerConvite, limparConvite, salvarTermosAceitos, CHAVE_EQUIPE, CHAVE_CLIENTE, CHAVE_CPF, CHAVE_KYC_EQUIPE } from '../utils/convitePendente';
import { TERMO_PARCEIRO, TERMO_PARCEIRO_PREAMBULO, TERMO_PARCEIRO_VERSAO, DECLARACAO_REPASSE } from '../components/ConviteParceiro';
import { TERMO_JURIDICO, TERMO_JURIDICO_PREAMBULO, TERMO_JURIDICO_VERSAO } from '../components/TermoJuridico';

const ROLE_CONFIG = {
  analista: {
    emoji: '🔍',
    label: 'Analista de Imóveis',
    cor: '#0D63DB',
    descricao: 'Você foi selecionado para integrar nossa equipe como Analista — responsável pela avaliação de viabilidade e elaboração de laudos técnicos.',
    passos_extras: [
      { key: 'especialidade', label: 'Qual é sua área de especialidade?', tipo: 'select', opts: ['Análise financeira','Análise jurídica','Ambas'] },
      { key: 'experiencia', label: 'Há quanto tempo atua com leilões?', tipo: 'select', opts: ['Menos de 1 ano','1 a 3 anos','3 a 5 anos','Mais de 5 anos'] },
    ],
  },
  advogado: {
    emoji: '⚖️',
    label: 'Advogado Parceiro',
    cor: '#7c3aed',
    descricao: 'Você foi selecionado como Advogado Parceiro — responsável pela análise jurídica de editais, matrículas e processos.',
    passos_extras: [
      { key: 'oab', label: 'Qual é o seu número de OAB?', tipo: 'text', placeholder: 'Ex: 123456/SP' },
      { key: 'areas_atuacao', label: 'Qual é sua área de atuação principal?', tipo: 'select', opts: ['Direito Imobiliário','Direito Civil','Execuções e Leilões','Outro'] },
      // 10/10 (dono): para onde vão as comunicações do sistema (pedidos de atualização, guias de
      // parcela, casos). Vira juridico_destinatarios no 1º acesso ao portal (api/juridico-destinatarios).
      { key: 'emails_comunicacao', label: 'Quais e-mails devem receber as comunicações do sistema? (separe por vírgula — o primeiro é o principal)', tipo: 'text', placeholder: 'Ex: contato@escritorio.adv.br, socio@escritorio.adv.br' },
    ],
  },
  consultor: {
    emoji: '🤝',
    label: 'Consultor / Afiliado',
    cor: '#059669',
    descricao: 'Você foi selecionado como Consultor Parceiro — responsável pela captação e relacionamento com clientes investidores.',
    passos_extras: [
      { key: 'como_conheceu', label: 'Como conheceu o BidPro Brasil?', tipo: 'select', opts: ['Indicação de parceiro','Redes sociais','Evento','Outro'] },
      { key: 'carteira', label: 'Possui carteira de clientes investidores?', tipo: 'select', opts: ['Sim, ativa','Em construção','Não ainda'] },
    ],
  },
  afiliado: {
    emoji: '📣',
    label: 'Afiliado',
    cor: '#db2777',
    descricao: 'Você foi convidado como Afiliado do BidPro Brasil. Divulgue seus links de venda e ganhe comissão sobre cada venda que vier por eles.',
    passos_extras: [
      { key: 'canal', label: 'Como você vai divulgar?', tipo: 'select', opts: ['Instagram','YouTube','TikTok','WhatsApp/Grupos','Site/Blog','Outro'] },
      { key: 'audiencia', label: 'Tamanho aproximado da sua audiência?', tipo: 'select', opts: ['Até 5 mil','5 a 20 mil','20 a 100 mil','Mais de 100 mil'] },
    ],
  },
  leiloeiro: {
    emoji: '🔨',
    label: 'Leiloeiro Oficial',
    cor: '#ea580c',
    descricao: 'Você foi convidado como Leiloeiro Parceiro da plataforma BidPro Brasil. Conecte seus imóveis e amplie o alcance dos seus leilões para toda a nossa base de investidores.',
    passos_extras: [
      { key: 'junta', label: 'Qual é a sua Junta Comercial de credenciamento?', tipo: 'select', opts: ['JUCESP (SP)','JUCERJ (RJ)','JUCEMG (MG)','JUCESE (SE)','JUCEMA (MA)','JUCEPA (PA)','JUCEBA (BA)','JUCEPE (PE)','JUCEAM (AM)','JUCEGO (GO)','Outra'] },
      { key: 'matricula', label: 'Número da matrícula de leiloeiro oficial', tipo: 'text', placeholder: 'Ex: 0123-SP' },
      { key: 'site', label: 'URL do seu site ou plataforma de leilões', tipo: 'text', placeholder: 'https://seuleilao.com.br' },
    ],
  },
  admin: {
    emoji: '🛡️',
    label: 'Administrador',
    cor: '#111111',
    descricao: 'Você foi convidado como Administrador da plataforma BidPro Brasil.',
    passos_extras: [],
  },
};

const PASSOS_BASE = [
  { key: 'nome',     label: 'Qual é o seu nome completo?',       tipo: 'text',  placeholder: 'Nome e sobrenome' },
  { key: 'email',    label: 'Qual é o seu melhor e-mail?',        tipo: 'email', placeholder: 'seuemail@exemplo.com' },
  { key: 'cpf',      label: 'Qual é o seu CPF?',                  tipo: 'text',  placeholder: '000.000.000-00', mask: 'cpf' },
  { key: 'telefone', label: 'Qual é o seu WhatsApp / telefone?',  tipo: 'text',  placeholder: '(00) 00000-0000', mask: 'tel' },
];

const PASSO_SELFIE_ROSTO = {
  key: 'selfie_rosto',
  label: 'Tire uma selfie — só o rosto, frente para a câmera',
  tipo: 'foto',
  instrucao: 'Olhe diretamente para a câmera. Boa iluminação, sem óculos escuros ou bonés.',
  validacao_tipo: 'rosto',
};

const PASSO_DOC = {
  key: 'doc_frente',
  label: 'Fotografe seu documento — RG ou CNH (frente)',
  tipo: 'foto',
  instrucao: 'Coloque o documento em superfície plana com boa iluminação. Deve estar completamente visível e legível.',
  validacao_tipo: 'documento',
};

const PASSO_SELFIE_DOC = {
  key: 'selfie_doc',
  label: 'Selfie segurando o documento ao lado do rosto',
  tipo: 'foto',
  instrucao: 'Segure o documento aberto ao lado do rosto. Ambos devem estar nítidos e visíveis.',
  validacao_tipo: 'ambos',
};

// ── QUEM RECEBE VALORES ASSINA UM TERMO, E ASSINA AQUI (28/08, regra do dono) ───────────────
// "Todo usuário que envolve receber valores deve ter o termo explícito." O aceite passa a ser
// um PASSO do convite, com o documento aberto na tela — não uma linha de letra miúda no fim.
//
// O papel decide QUAL termo: advogado assina o do jurídico (é ele que rege o repasse do êxito
// e o sigilo profissional); consultor e afiliado assinam o do Programa de Parceiros.
// `analista` fica de fora por ora — o percentual dele é 0 e NÃO existe termo próprio; inventar
// um agora seria escrever contrato para uma remuneração que ainda não foi decidida.
const TERMO_POR_PAPEL = {
  advogado:  { chave: 'juridico', versao: TERMO_JURIDICO_VERSAO, titulo: 'Termo de Adesão — Advogado Parceiro', preambulo: TERMO_JURIDICO_PREAMBULO, clausulas: TERMO_JURIDICO, declaracao: `Li e concordo com o Termo de Adesão do Advogado Parceiro, e declaro que minha inscrição na OAB está regular e ativa. ${DECLARACAO_REPASSE}` },
  consultor: { chave: 'parceiro', versao: TERMO_PARCEIRO_VERSAO, titulo: 'Termo de Adesão — Programa de Parceiros', preambulo: TERMO_PARCEIRO_PREAMBULO, clausulas: TERMO_PARCEIRO, declaracao: `Li e concordo com o Termo de Adesão do Programa de Parceiros. ${DECLARACAO_REPASSE}` },
  afiliado:  { chave: 'parceiro', versao: TERMO_PARCEIRO_VERSAO, titulo: 'Termo de Adesão — Programa de Parceiros', preambulo: TERMO_PARCEIRO_PREAMBULO, clausulas: TERMO_PARCEIRO, declaracao: `Li e concordo com o Termo de Adesão do Programa de Parceiros. ${DECLARACAO_REPASSE}` },
};

const PASSO_TERMO = { key: 'termo_aceito', label: 'Leia e aceite o termo da sua parceria', tipo: 'termo' };

const PASSO_SENHA    = { key: 'senha',           label: 'Crie uma senha de acesso',               tipo: 'password', placeholder: 'Mínimo 8 caracteres' };
const PASSO_CONFIRMA = { key: 'confirma_senha',  label: 'Confirme sua senha',                     tipo: 'password', placeholder: 'Repita a senha' };

function maskCPF(v) {
  return v.replace(/\D/g,'').slice(0,11).replace(/(\d{3})(\d)/,'$1.$2').replace(/(\d{3})(\d)/,'$1.$2').replace(/(\d{3})(\d{1,2})$/,'$1-$2');
}
function maskTel(v) {
  return v.replace(/\D/g,'').slice(0,11).replace(/^(\d{2})(\d)/,'($1) $2').replace(/(\d{5})(\d{4})$/,'$1-$2');
}

// ─── Componente de Foto KYC ───────────────────────────────────────────────────
function PastoFoto({ cor, instrucao, validacaoTipo, onCapturada, onRefazer }) {
  const videoRef = useRef(null);
  const canvasRef = useRef(null);
  const streamRef = useRef(null);
  const [camAtiva, setCamAtiva] = useState(false);
  const [foto, setFoto] = useState(null);
  const [validando, setValidando] = useState(false);
  const [validacaoOk, setValidacaoOk] = useState(null);
  const [msgValidacao, setMsgValidacao] = useState('');
  const [erroCam, setErroCam] = useState('');

  const iniciarCam = useCallback(async () => {
    setErroCam('');
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'user' }, audio: false });
      streamRef.current = stream;
      if (videoRef.current) videoRef.current.srcObject = stream;
      setCamAtiva(true);
    } catch {
      setErroCam('Não foi possível acessar a câmera. Use o botão de upload abaixo.');
    }
  }, []);

  const pararCam = useCallback(() => {
    streamRef.current?.getTracks().forEach(t => t.stop());
    streamRef.current = null;
    setCamAtiva(false);
  }, []);

  useEffect(() => { iniciarCam(); return () => pararCam(); }, []);

  const capturar = () => {
    const canvas = canvasRef.current;
    const video = videoRef.current;
    if (!canvas || !video) return;
    canvas.width = video.videoWidth;
    canvas.height = video.videoHeight;
    canvas.getContext('2d').drawImage(video, 0, 0);
    const dataUrl = canvas.toDataURL('image/jpeg', 0.85);
    setFoto(dataUrl);
    pararCam();
    validarFoto(dataUrl);
  };

  const uploadFoto = (e) => {
    const file = e.target.files[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = (ev) => {
      const dataUrl = ev.target.result;
      setFoto(dataUrl);
      pararCam();
      validarFoto(dataUrl);
    };
    reader.readAsDataURL(file);
  };

  const validarFoto = async (dataUrl) => {
    setValidando(true);
    setValidacaoOk(null);
    setMsgValidacao('');
    try {
      const res = await apiCall('/api/validar-selfie', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ imagem: dataUrl, tipo: validacaoTipo }),
      });
      // `.ok` CHECADO antes de ler o corpo: um 4xx/5xx traz JSON sem `ok` e caía no ramo
      // genérico, escondendo o motivo real da recusa.
      const data = await res.json().catch(() => ({}));
      if (res.ok && data.ok) {
        setValidacaoOk(true);
        setMsgValidacao(data.mensagem || 'Imagem verificada com sucesso.');
        onCapturada(dataUrl);
      } else {
        setValidacaoOk(false);
        setMsgValidacao(data.mensagem || data.error || 'Não foi possível verificar. Tente novamente.');
      }
    } catch {
      // FALHA NÃO É APROVAÇÃO (08/08). Este catch fazia `setValidacaoOk(true)` e chamava
      // `onCapturada` — ou seja, queda de rede ou erro 500 do servidor viravam "identidade
      // verificada", e a pessoa seguia no convite de equipe com a mensagem de que a equipe
      // faria conferência manual. Nenhuma conferência era registrada em lugar nenhum: o
      // erro virava aprovação silenciosa, no fluxo que dá ACESSO à operação.
      setValidacaoOk(false);
      setMsgValidacao('Não consegui verificar agora (falha de conexão). Tente novamente em instantes.');
    }
    setValidando(false);
  };

  const refazer = () => {
    setFoto(null);
    setValidacaoOk(null);
    setMsgValidacao('');
    // 19/08: refazer limpava só o estado LOCAL — se a nova foto fosse recusada, o form do
    // pai ainda guardava a foto ANTIGA aprovada e o "Continuar" seguia habilitado: o KYC
    // prosseguia com uma foto que não é a da tela. Refazer limpa o pai também.
    onRefazer?.();
    iniciarCam();
  };

  return (
    <div>
      {/* Instrução */}
      {instrucao && !foto && (
        <div style={{ background: '#f0fdf4', border: '1px solid #bbf7d0', borderRadius: 10, padding: '10px 14px', fontSize: 12, color: '#15803d', marginBottom: 14, lineHeight: 1.6 }}>
          📋 {instrucao}
        </div>
      )}

      {/* Preview / câmera */}
      <div style={{ position: 'relative', background: '#111111', borderRadius: 16, overflow: 'hidden', aspectRatio: '4/3', marginBottom: 16, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
        {foto ? (
          <img src={foto} alt="foto" style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
        ) : camAtiva ? (
          <video ref={videoRef} autoPlay playsInline muted style={{ width: '100%', height: '100%', objectFit: 'cover', transform: 'scaleX(-1)' }} />
        ) : (
          <div style={{ textAlign: 'center', color: '#475569', padding: 24 }}>
            <Camera size={48} color="#334155" style={{ marginBottom: 12 }} />
            <div style={{ fontSize: 13 }}>{erroCam || 'Carregando câmera…'}</div>
          </div>
        )}
        <canvas ref={canvasRef} style={{ display: 'none' }} />

        {/* Overlay de validação */}
        {validando && (
          <div style={{ position: 'absolute', inset: 0, background: 'rgba(0,0,0,0.7)', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: 12 }}>
            <Loader2 size={32} color="white" style={{ animation: 'spin 1s linear infinite' }} />
            <span style={{ color: 'white', fontSize: 14, fontWeight: 600 }}>Verificando…</span>
          </div>
        )}
      </div>

      {/* Resultado da validação */}
      {msgValidacao && (
        <div style={{ padding: '10px 14px', borderRadius: 10, marginBottom: 14, fontSize: 13, fontWeight: 600, display: 'flex', alignItems: 'center', gap: 8,
          background: validacaoOk ? '#f0fdf4' : '#fef2f2',
          color: validacaoOk ? '#15803d' : '#dc2626',
          border: `1px solid ${validacaoOk ? '#bbf7d0' : '#fecaca'}` }}>
          {validacaoOk ? <CheckCircle2 size={15} /> : <AlertCircle size={15} />}
          {msgValidacao}
        </div>
      )}

      {/* Botões */}
      <div style={{ display: 'flex', gap: 8 }}>
        {!foto && camAtiva && (
          <button onClick={capturar}
            style={{ flex: 1, padding: '12px', background: cor, color: 'white', border: 'none', borderRadius: 10, fontWeight: 700, fontSize: 14, cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 8 }}>
            <Camera size={16} /> Capturar foto
          </button>
        )}
        {foto && (
          <button onClick={refazer}
            style={{ flex: 1, padding: '12px', background: '#f1f5f9', color: '#475569', border: 'none', borderRadius: 10, fontWeight: 700, fontSize: 14, cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 8 }}>
            <RefreshCw size={15} /> Refazer foto
          </button>
        )}
        <label style={{ flex: foto ? 1 : 0, padding: '12px 16px', background: '#f1f5f9', color: '#475569', border: '1px dashed #cbd5e1', borderRadius: 10, fontWeight: 700, fontSize: 13, cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 6, whiteSpace: 'nowrap' }}>
          <Upload size={14} /> {foto ? 'Trocar' : 'Upload'}
          <input type="file" accept="image/*" style={{ display: 'none' }} onChange={uploadFoto} />
        </label>
      </div>
    </div>
  );
}

// Comprime imagem para 800px max width a 80% quality
async function comprimirImagem(dataUrl) {
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => {
      const MAX = 800;
      let w = img.width;
      let h = img.height;
      if (w > MAX) { h = Math.round(h * MAX / w); w = MAX; }
      const canvas = document.createElement('canvas');
      canvas.width = w; canvas.height = h;
      canvas.getContext('2d').drawImage(img, 0, 0, w, h);
      resolve(canvas.toDataURL('image/jpeg', 0.8));
    };
    img.src = dataUrl;
  });
}

// ─── Página principal ─────────────────────────────────────────────────────────
export default function ConviteEquipe() {
  const { token } = useParams();
  const captcha = useCaptcha();
  const nav = useNavigate();
  const { user, refreshPerfil } = useAuth();

  const [ativandoConsultor, setAtivandoConsultor] = useState(false);
  const [ativarErro, setAtivarErro] = useState('');
  const [faltando, setFaltando] = useState(null); // null=carregando · []=completo · [...]=o que falta
  const [compl, setCompl] = useState({ nome: '', telefone: '', cidade: '', uf: '', cpf: '' });
  const [convite, setConvite] = useState(null);
  const [loading, setLoading] = useState(true);
  const [erro, setErro] = useState('');
  const [passoAtual, setPasso] = useState(0);
  const [form, setForm] = useState({});
  const [showSenha, setShowSenha] = useState(false);
  const [enviando, setEnviando] = useState(false);
  const [concluido, setConcluido] = useState(false);
  const [precisaConfirmarEmail, setPrecisaConfirmarEmail] = useState(false);
  const [erroPasso, setErroPasso] = useState('');
  // PENDÊNCIAS QUE NÃO BLOQUEIAM O CADASTRO MAS PRECISAM SER VISÍVEIS (31/08). A tela final
  // anunciava "Bem-vindo à equipe como {papel}" mesmo quando o papel NÃO foi aplicado e/ou o
  // KYC se perdeu — os dois casos só deixavam um `console.warn`, que nenhum cadastrando lê.
  // O próprio arquivo já tratava assim a falha do contrato operacional (o `alert` do bloco de
  // contrato): "não bloqueia o cadastro, mas a ausência tem que ser VISÍVEL para alguém correr
  // atrás". Aqui a lista leva isso para a tela de conclusão, ao lado do papel.
  const [avisosPos, setAvisosPos] = useState([]);

  // CONSULTOR + usuário logado: descobre o que FALTA para completar o cadastro do role e os
  // requisitos de parceiro (nome completo, telefone, cidade/UF, CPF) — o convite pede só o que
  // falta antes de habilitar a função (pedido do dono, 22/08).
  useEffect(() => {
    if (!convite || !user) return;
    if ((convite.roles?.[0]) !== 'consultor') return;
    let vivo = true;
    (async () => {
      // padrao-ok: falha de leitura → p indefinido → todos os campos entram como "faltando" (a tela pede tudo); nunca pula dado exigido
      const { data: p } = await supabase.from('perfis').select('nome, telefone, endereco_cidade, endereco_uf').eq('id', user.id).single();
      let temCpf = false;
      try {
        const r = await apiCall('/api/cpf-revelar', { method: 'POST', body: JSON.stringify({ ids: [user.id] }) });
        if (r.ok) { const d = await r.json().catch(() => ({})); temCpf = !!d?.cpfs?.[user.id]; }
      } catch { /* sem cpf-revelar → trata como ausente e pede */ }
      const falta = [];
      if (!validarNome(p?.nome || '').ok) falta.push('nome');
      if (!(p?.telefone || '').replace(/\D/g, '')) falta.push('telefone');
      if (!(p?.endereco_cidade || '').trim() || !(p?.endereco_uf || '').trim()) falta.push('cidade');
      if (!temCpf) falta.push('cpf');
      if (vivo) { setCompl(c => ({ ...c, nome: p?.nome || '', telefone: p?.telefone || '', cidade: p?.endereco_cidade || '', uf: p?.endereco_uf || '' })); setFaltando(falta); }
    })();
    return () => { vivo = false; };
  }, [convite, user]);

  useEffect(() => {
    if (!token) return;
    // SEGURANÇA: valida o token por RPC de correspondência EXATA (get_convite_equipe_info).
    // A tabela convites_equipe não é mais legível por token (evita enumerar todos os
    // convites ativos e roubar um token de staff antes do convidado real).
    supabase.rpc('get_convite_equipe_info', { p_token: token })
      .then(({ data, error }) => {
        if (error || !data?.valido) setErro('Convite não encontrado, já utilizado ou expirado.');
        else setConvite(data);
        setLoading(false);
      });
  }, [token]);

  if (loading) return (
    <div style={{ minHeight: '100vh', background: '#111111', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
      <Loader2 size={32} color="#94a3b8" style={{ animation: 'spin 1s linear infinite' }} />
      <style>{`@keyframes spin{from{transform:rotate(0deg)}to{transform:rotate(360deg)}}`}</style>
    </div>
  );

  if (erro || !convite) return (
    <div style={{ minHeight: '100vh', background: '#111111', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 20 }}>
      <div style={{ textAlign: 'center', maxWidth: 440 }}>
        <AlertCircle size={48} color="#dc2626" style={{ margin: '0 auto 16px' }} />
        <h2 style={{ color: 'white', marginBottom: 8 }}>Convite inválido</h2>
        <p style={{ color: '#94a3b8', marginBottom: 24 }}>{erro}</p>
        <button onClick={() => nav('/login')} style={{ padding: '10px 24px', background: '#0D63DB', color: 'white', border: 'none', borderRadius: 10, fontWeight: 700, cursor: 'pointer' }}>
          Ir para Login
        </button>
      </div>
    </div>
  );

  const roleKey = convite.roles?.[0] || 'analista';
  const cfg = ROLE_CONFIG[roleKey] || ROLE_CONFIG.analista;

  // CONSULTOR + USUÁRIO JÁ LOGADO (22/08): o convite de consultor habilita uma CAPACIDADE
  // (vendedor_tipo='consultor'), não um cadastro novo. Quem já tem conta não precisa refazer
  // signup/KYC — só confirmar a identificação (já está logado) e ativar. A RPC preserva o role.
  const ativarConsultorLogado = async () => {
    setAtivandoConsultor(true); setAtivarErro('');
    const falta = faltando || [];
    // Valida e SALVA o que falta ANTES de habilitar (exigências do role + parceiro).
    try {
      if (falta.includes('nome')) { const v = validarNome(compl.nome); if (!v.ok) throw new Error(v.erro); }
      if (falta.includes('telefone')) { const v = validarTelefone(compl.telefone); if (!v.ok) throw new Error(v.erro); }
      if (falta.includes('cidade') && (!compl.cidade.trim() || !/^[A-Za-z]{2}$/.test(compl.uf.trim()))) throw new Error('Informe cidade e UF (ex.: Palmas / TO).');
      if (falta.includes('cpf') && compl.cpf.replace(/\D/g, '').length !== 11) throw new Error('Informe um CPF válido (11 dígitos).');

      const patch = {};
      if (falta.includes('nome')) patch.nome = normalizarNome(compl.nome);
      if (falta.includes('telefone')) patch.telefone = compl.telefone.replace(/\D/g, '');
      if (falta.includes('cidade')) { patch.endereco_cidade = compl.cidade.trim(); patch.endereco_uf = compl.uf.trim().toUpperCase(); }
      if (Object.keys(patch).length) {
        const { error: ePerf } = await supabase.from('perfis').update(patch).eq('id', user.id).select().single();
        if (ePerf) throw new Error('Não foi possível salvar seus dados. Tente novamente.');
      }
      if (falta.includes('cpf')) {
        const rc = await apiCall('/api/cpf-set', { method: 'POST', body: JSON.stringify({ cpf: compl.cpf.replace(/\D/g, '') }) });
        if (!rc.ok) throw new Error('Não foi possível salvar o CPF. Tente novamente.');
      }
    } catch (e) { setAtivarErro(e.message || 'Complete os dados para ativar.'); setAtivandoConsultor(false); return; }

    // padrao-ok: ativa a capacidade do PRÓPRIO usuário logado; a RPC exige auth.uid()=p_user_id (efetivo/suporte seria rejeitado)
    const { data, error } = await supabase.rpc('usar_convite_equipe', { p_token: token, p_user_id: user.id });
    if (error || !data?.ok) {
      setAtivarErro(data?.erro || error?.message || 'Não foi possível ativar agora. Tente novamente.');
      setAtivandoConsultor(false);
      return;
    }
    try { await refreshPerfil?.(); } catch { /* segue: a capacidade já foi gravada */ }
    setConcluido(true);
    setTimeout(() => nav('/consultor'), 1600);
  };

  if (user && roleKey === 'consultor' && !concluido) {
    const falta = faltando || [];
    const inp = { width: '100%', padding: '10px 12px', border: '1px solid #e2e8f0', borderRadius: 10, fontSize: 14, outline: 'none', boxSizing: 'border-box' };
    return (
    <div style={{ minHeight: '100vh', background: '#111111', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 20 }}>
      <div style={{ maxWidth: 460, width: '100%', background: 'white', borderRadius: 20, padding: '36px 30px', textAlign: 'center', boxShadow: '0 24px 60px rgba(0,0,0,0.4)' }}>
        <div style={{ fontSize: 34, marginBottom: 12 }}>{cfg.emoji}</div>
        <h1 style={{ fontSize: 22, fontWeight: 900, color: '#111', margin: '0 0 10px' }}>Ativar função de Consultor</h1>
        <p style={{ color: '#475569', fontSize: 14.5, lineHeight: 1.7, marginBottom: 20 }}>
          Você já está identificado na sua conta. Ao ativar, você atua como <strong>Consultor</strong> (seu plano atual continua o mesmo) e ganha seu link de indicação.
        </p>
        {faltando === null ? (
          <div style={{ color: '#94a3b8', fontSize: 13, padding: '10px 0' }}><Loader2 size={18} style={{ animation: 'spin 1s linear infinite' }} /></div>
        ) : (
          <>
            {falta.length > 0 && (
              <div style={{ textAlign: 'left', display: 'grid', gap: 10, marginBottom: 18 }}>
                <p style={{ fontSize: 12.5, color: '#64748b', margin: 0 }}>Complete os dados exigidos para atuar como parceiro:</p>
                {falta.includes('nome') && <input style={inp} placeholder="Nome completo" value={compl.nome} onChange={e => setCompl(c => ({ ...c, nome: e.target.value }))} />}
                {falta.includes('telefone') && <input style={inp} placeholder="WhatsApp / telefone" value={compl.telefone} onChange={e => setCompl(c => ({ ...c, telefone: maskTel(e.target.value) }))} />}
                {falta.includes('cidade') && (
                  <div style={{ display: 'flex', gap: 8 }}>
                    <input style={{ ...inp, flex: 1 }} placeholder="Cidade" value={compl.cidade} onChange={e => setCompl(c => ({ ...c, cidade: e.target.value }))} />
                    <input style={{ ...inp, width: 70 }} maxLength={2} placeholder="UF" value={compl.uf} onChange={e => setCompl(c => ({ ...c, uf: e.target.value.toUpperCase() }))} />
                  </div>
                )}
                {falta.includes('cpf') && <input style={inp} placeholder="CPF" value={compl.cpf} onChange={e => setCompl(c => ({ ...c, cpf: maskCPF(e.target.value) }))} />}
              </div>
            )}
            {ativarErro && <p style={{ color: '#dc2626', fontSize: 13, marginBottom: 14 }}>{ativarErro}</p>}
            <button onClick={ativarConsultorLogado} disabled={ativandoConsultor}
              style={{ padding: '13px 28px', background: cfg.cor, color: 'white', border: 'none', borderRadius: 12, fontWeight: 800, fontSize: 15, cursor: ativandoConsultor ? 'default' : 'pointer', opacity: ativandoConsultor ? 0.6 : 1, display: 'inline-flex', alignItems: 'center', gap: 8 }}>
              {ativandoConsultor ? <Loader2 size={16} style={{ animation: 'spin 1s linear infinite' }} /> : <CheckCircle2 size={16} />}
              {ativandoConsultor ? 'Ativando…' : (falta.length ? 'Salvar e ativar' : 'Ativar minha função de consultor')}
            </button>
          </>
        )}
        <style>{`@keyframes spin{from{transform:rotate(0deg)}to{transform:rotate(360deg)}}`}</style>
      </div>
    </div>
    );
  }

  const termoDoPapel = TERMO_POR_PAPEL[roleKey] || null;
  const passos = [
    ...PASSOS_BASE,
    ...cfg.passos_extras,
    PASSO_SELFIE_ROSTO,
    PASSO_DOC,
    PASSO_SELFIE_DOC,
    // O termo vem ANTES da senha: quem não concorda para aqui, sem ter criado conta nenhuma.
    ...(termoDoPapel ? [PASSO_TERMO] : []),
    PASSO_SENHA,
    PASSO_CONFIRMA,
  ];

  const totalPassos = passos.length;
  const passo = passos[passoAtual];
  const progresso = Math.round((passoAtual / totalPassos) * 100);

  const setVal = (k, v) => setForm(p => ({ ...p, [k]: v }));

  const aplicarMascara = (k, v) => {
    if (k === 'cpf') return maskCPF(v);
    if (k === 'telefone') return maskTel(v);
    return v;
  };

  const isFoto = passo.tipo === 'foto';

  const validarPasso = () => {
    if (isFoto) {
      return form[passo.key] ? '' : 'Capture ou envie uma foto para continuar.';
    }
    if (passo.tipo === 'termo') {
      if (!form.termo_aceito) return 'É preciso ler e aceitar o termo para continuar.';
      // Advogado entra JÁ como parceiro (12/10, dono: "para ele já entrar como parceiro e poder
      // indicar e vender") — o aceite do Programa de Parceiros é passo explícito, não presumido.
      if (roleKey === 'advogado' && !form.parceria_aceita) return 'Aceite também o Programa de Parceiros para poder indicar e vender.';
      return '';
    }
    const v = (form[passo.key] || '').trim();
    if (!v) return 'Preencha este campo para continuar.';
    if (passo.key === 'email' && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v)) return 'Email inválido.';
    if (passo.key === 'cpf' && v.replace(/\D/g, '').length < 11) return 'CPF deve ter 11 dígitos.';
    if (passo.key === 'emails_comunicacao') {
      const lista = v.split(/[,;\s]+/).filter(Boolean);
      if (lista.some(e => !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e))) return 'Confira os e-mails (separe por vírgula).';
    }
    // A tela PEDE "nome completo" desde sempre e aceitava um nome só — pedido sem regra é
    // sugestão. Mesma régua do cadastro comum (src/lib/nome.js).
    if (passo.key === 'nome') { const vn = validarNome(v); if (!vn.ok) return vn.erro; }
    if (passo.key === 'telefone') { const vt = validarTelefone(v); if (!vt.ok) return vt.erro; }
    // 18/08: aqui a senha exigia só 8 CARACTERES, enquanto Login e Checkout exigem maiúscula,
    // minúscula, número e especial desde 15/08. Era a cópia que não recebeu o conserto — e no
    // fluxo de EQUIPE, que entra com mais permissão que cliente. Passa a usar a regra única.
    if (passo.key === 'senha' && !senhaForte(v)) return MSG_SENHA_FRACA;
    if (passo.key === 'confirma_senha' && v !== form['senha']) return 'As senhas não coincidem.';
    return '';
  };

  const avancar = async () => {
    const err = validarPasso();
    if (err) { setErroPasso(err); return; }
    setErroPasso('');
    if (passoAtual < totalPassos - 1) {
      setPasso(p => p + 1);
    } else {
      await finalizarCadastro();
    }
  };

  const voltar = () => { if (passoAtual > 0) { setPasso(p => p - 1); setErroPasso(''); } };

  const finalizarCadastro = async () => {
    setEnviando(true);
    try {
      // Comprimir as 3 fotos KYC. Elas são gravadas de forma privada em
      // convites_equipe.kyc_fotos (RLS: só equipe/admin lê) via salvar_kyc_equipe.
      // NÃO subimos a selfie para o bucket público de fotos de imóvel — é dado
      // biométrico sensível (LGPD) e o bucket permite listagem.
      const selfie_rosto_compressed = form.selfie_rosto ? await comprimirImagem(form.selfie_rosto) : null;
      const doc_frente_compressed   = form.doc_frente   ? await comprimirImagem(form.doc_frente)   : null;
      const selfie_doc_compressed   = form.selfie_doc   ? await comprimirImagem(form.selfie_doc)   : null;

      // Persiste o token para resgate do convite APÓS a autenticação (o RPC
      // usar_convite_equipe agora exige sessão e só eleva o próprio perfil; se o
      // cadastro exigir confirmação de e-mail, o AuthContext resgata no 1º login).
      if (token) salvarConvite(CHAVE_EQUIPE, token);
      // O ACEITE VIAJA COM O CONVITE. O carimbo no banco exige sessão, e o link de confirmação
      // de e-mail abre em outra aba (às vezes em outro aparelho) — foi assim que convite e
      // indicação já se perderam antes. Guardado aqui, o AuthContext o transforma em registro
      // no primeiro login, DEPOIS de resgatar o convite (a RPC do jurídico exige o papel já
      // elevado). Sem isto, a pessoa leria e aceitaria o termo e o banco ficaria sem prova.
      if (termoDoPapel && form.termo_aceito) {
        salvarTermosAceitos({
          [termoDoPapel.chave]: termoDoPapel.versao,
          ...(roleKey === 'advogado' && form.parceria_aceita ? { parceiro: TERMO_PARCEIRO_VERSAO } : {}),
        });
      }

      const extraData = Object.fromEntries(cfg.passos_extras.map(p => [p.key, form[p.key] || '']));

      const { data: signUpData, error: signUpError } = await supabase.auth.signUp({
        email: form.email.trim(),
        password: form.senha,
        options: {
          ...(await captcha.aguardarOpcoes()),
          data: {
            nome: normalizarNome(form.nome),
            // 19/08: ia com máscara "(27) 99999-9999" enquanto todos os outros fluxos gravam
            // só dígitos — perfis de EQUIPE ficavam em formato diferente do resto da base.
            telefone: form.telefone.replace(/\D/g, ''),
            role: roleKey,
            lgpd_aceito: true,
            lgpd_data: new Date().toISOString(),
            ...extraData,
          },
        },
      });
      if (signUpError) throw signUpError;
      // E-MAIL JÁ CADASTRADO NÃO DEVOLVE ERRO (10/08). Com "Confirm email" ligado, o Supabase
      // protege contra enumeração: responde 200 com um usuário FANTASMA, `identities: []` e
      // `confirmation_sent_at` preenchido — e não envia e-mail nenhum. Checando só o
      // `signUpError`, esta tela levava a pessoa pelos 9 passos e as 3 fotos de KYC e terminava
      // em "Cadastro concluído! Verifique também seu e-mail" com uma senha que não abre nada:
      // a conta antiga, com a senha antiga, é a única que existe.
      // Os outros dois fluxos de cadastro da base já tinham este guard (`Login.jsx:333` e
      // `Checkout.jsx:645`) — aqui foi omissão, não decisão. O convite NÃO se perde: o
      // AuthContext resgata `CHAVE_EQUIPE` no primeiro login (por isso a orientação é logar).
      if (signUpData?.user && Array.isArray(signUpData.user.identities) && signUpData.user.identities.length === 0) {
        throw new Error('Este e-mail já tem conta no BidPro Brasil. Faça login (ou recupere a senha) com ele — seu convite de equipe é aplicado automaticamente no primeiro acesso.');
      }
      if (signUpData?.user?.confirmation_sent_at) setPrecisaConfirmarEmail(true);

      // KYC ANTES DO RESGATE — a ORDEM é o bug (10/08). `usar_convite_equipe` faz
      // `set ativo = false` no convite, e `salvar_kyc_equipe` filtra por
      // `ativo = true and kyc_fotos is null` (ver seguranca_convites_kyc_enumeracao.sql).
      // Rodando o resgate primeiro, as 3 fotos que a pessoa acabou de tirar eram descartadas
      // EM SILÊNCIO — e o retorno do RPC nem era checado. Salvando antes, o convite ainda está
      // ativo e as fotos entram; e agora o resultado é conferido, porque KYC perdido só
      // reaparece pedindo tudo de novo ao usuário.
      const fotosKyc = {
        selfie_rosto: selfie_rosto_compressed,
        doc_frente: doc_frente_compressed,
        selfie_doc: selfie_doc_compressed,
        validado_em: new Date().toISOString(),
      };
      // #430 item 2 (19/12): sem sessão (confirmação de e-mail) o RPC recusa sempre — as fotos vão para o 1º login.
      if ((selfie_rosto_compressed || doc_frente_compressed || selfie_doc_compressed) && !signUpData?.session && signUpData?.user?.id) {
        salvarConvite(CHAVE_KYC_EQUIPE, JSON.stringify({ uid: signUpData.user.id, token, fotos: fotosKyc }));
        if (!lerConvite(CHAVE_KYC_EQUIPE)) {
          setAvisosPos((v) => [...v, 'Não consegui guardar suas fotos de verificação (KYC) neste aparelho. Avise o administrador — elas serão solicitadas novamente antes de você poder sacar.']);
        }
      } else if (selfie_rosto_compressed || doc_frente_compressed || selfie_doc_compressed) {
        const { data: rKyc, error: eKyc } = await supabase.rpc('salvar_kyc_equipe', {
          p_token: token,
          p_fotos: fotosKyc,
        });
        // `salvar_kyc_equipe` devolve BOOLEAN (`return found`), não `{ok,erro}` — testar
        // `rKyc?.ok === false` nunca é verdadeiro (booleano não tem `.ok`), então uma recusa
        // real (convite já tinha kyc_fotos, token inválido, convite desativado) passava como
        // "salvo" (03/09, achado do bloco 2). Atenuado porque `anon` não tem EXECUTE — só o
        // caminho de cadastro AUTO-CONFIRMADO (já com sessão) chegava a essa recusa silenciosa.
        if (eKyc || rKyc !== true) {
          console.warn('[convite-equipe] KYC não salvo:', eKyc?.message || (rKyc === false ? 'convite sem gravação disponível (token inválido, inativo ou já com KYC)' : 'resposta inesperada'));
          // KYC perdido só reaparece pedindo TUDO de novo à pessoa — ela precisa saber agora.
          setAvisosPos((v) => [...v, 'Suas fotos de verificação (KYC) não foram salvas. Avise o administrador — elas serão solicitadas novamente antes de você poder sacar.']);
        }
      }

      if (signUpData?.user?.id) {
        // O RPC exige SESSÃO (`auth.uid()`): com confirmação de e-mail ligada, o signUp NÃO
        // devolve sessão e a chamada aqui volta {ok:false,'não autorizado'} — sempre. O
        // resgate real acontece no AuthContext, no primeiro login já autenticado. Só
        // chamamos quando há sessão (conta auto-confirmada); sem ela, guardamos o token
        // para o AuthContext resgatar. Antes a resposta era ignorada e a tela dava sucesso
        // como se o papel tivesse sido aplicado — a pessoa entrava como explorador (05/08).
        if (signUpData?.session) {
          // `error` DESTRUTURADO (31/08): sem ele, um 400/RLS deixava `rEq` indefinido, o teste
          // `rEq?.ok === false` dava falso e NEM o console.warn saía — sucesso completo sobre
          // um papel que não foi aplicado. Forma #2 no último passo do cadastro.
          const { data: rEq, error: eEq } = await supabase.rpc('usar_convite_equipe', {
            p_token: token,
            p_user_id: signUpData.user.id,
          });
          if (eEq || rEq?.ok === false) {
            console.warn('[convite-equipe] resgate:', eEq?.message || rEq?.erro);
            setAvisosPos((v) => [...v, `Sua conta foi criada, mas o acesso de ${cfg.label} ainda NÃO foi aplicado (${eEq?.message || rEq?.erro || 'falha no resgate do convite'}). Avise o administrador antes de iniciar atendimentos.`]);
          }
        } else {
          salvarConvite(CHAVE_EQUIPE, token);
        }
        // CPF gravado só como hash + cifra (nunca em texto claro). Se já houver
        // sessão (conta auto-confirmada), persiste agora; senão, no 1º acesso.
        // 04/12 (#561): sem sessão o CPF era descartado — agora vai para o 1º login (AuthContext).
        const cpfDig = (form.cpf || '').replace(/\D/g, '');
        if (cpfDig && signUpData?.session) {
          try {
            const rc = await apiCall('/api/cpf-set', { method: 'POST', body: JSON.stringify({ cpf: cpfDig }) });
            if (!rc.ok) { console.warn('[convite-equipe] CPF não gravado: HTTP', rc.status); salvarConvite(CHAVE_CPF, `${signUpData.user.id}:${cpfDig}`); }
          } catch (e) { console.warn('[convite-equipe] CPF adiado:', e?.message || e); salvarConvite(CHAVE_CPF, `${signUpData.user.id}:${cpfDig}`); }
        } else if (cpfDig) {
          salvarConvite(CHAVE_CPF, `${signUpData.user.id}:${cpfDig}`);
        }
      }

      // Gerar e enviar contrato operacional automaticamente (exceto admin)
      if (roleKey !== 'admin' && signUpData?.user?.id) {
        try {
          // 19/08: `apiCall` DEVOLVE a Response (não lança em não-2xx) — o `.ok` nunca era
          // checado e um 400/500 passava como sucesso: o novo membro da equipe entrava na
          // operação SEM contrato, sem erro na tela e sem rastro. Não bloqueia o cadastro,
          // mas a ausência tem que ser VISÍVEL para alguém correr atrás.
          const rc = await apiCall('/api/contratos-operacional', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              roleDestino: roleKey,
              emailDestinatario: form.email.trim(),
              nomeDestinatario: normalizarNome(form.nome),
            }),
          });
          if (!rc.ok) throw new Error(`HTTP ${rc.status}`);
        } catch (e) {
          alert(`Cadastro concluído, mas o CONTRATO OPERACIONAL não foi enviado (${e.message || 'falha'}). Avise o administrador para reenviá-lo — sem ele você não deve iniciar atendimentos.`);
        }
      }

      setConcluido(true);
    } catch (err) {
      setErroPasso(err.message || 'Erro ao criar conta. Tente novamente.');
    }
    setEnviando(false);
  };

  const handleKeyDown = (e) => { if (e.key === 'Enter' && !isFoto) avancar(); };

  if (concluido) return (
    <div style={{ minHeight: '100vh', background: 'linear-gradient(160deg, #111111 0%, #111111 100%)', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 20 }}>
      <div style={{ maxWidth: 480, width: '100%', textAlign: 'center' }}>
        <CheckCircle2 size={64} color="#10b981" style={{ margin: '0 auto 20px' }} />
        <h1 style={{ fontSize: 28, fontWeight: 900, color: 'white', margin: '0 0 12px' }}>Cadastro concluído!</h1>
        <p style={{ color: '#94a3b8', fontSize: 15, lineHeight: 1.7, marginBottom: 32 }}>
          {avisosPos.length === 0
            ? <>Bem-vindo à equipe BidPro Brasil como <strong style={{ color: 'white' }}>{cfg.label}</strong>.<br /></>
            : <>Sua conta foi criada.<br /></>}
          Seu cadastro foi concluído. Faça login para acessar a plataforma.
          {precisaConfirmarEmail && (
            <><br /><span style={{ fontSize: 13, color: '#94a3b8' }}>Verifique também seu e-mail para confirmar o acesso.</span></>
          )}
        </p>
        {/* O que ficou PENDENTE. Anunciar o papel quando ele não foi aplicado é dizer à pessoa
            que ela é uma coisa que o sistema não sabe que ela é — e ela só descobre ao tentar
            trabalhar. Com aviso, ela procura o administrador hoje. */}
        {avisosPos.length > 0 && (
          <div style={{ textAlign: 'left', background: '#7c2d12', border: '1px solid #ea580c', borderRadius: 12, padding: '14px 16px', marginBottom: 28 }}>
            <div style={{ fontSize: 13, fontWeight: 800, color: '#fed7aa', marginBottom: 8 }}>⚠️ Pendências deste cadastro</div>
            {avisosPos.map((a, i) => (
              <div key={i} style={{ fontSize: 13, color: '#ffedd5', lineHeight: 1.6, marginTop: i ? 8 : 0 }}>• {a}</div>
            ))}
          </div>
        )}
        <button onClick={() => nav('/login')}
          style={{ padding: '14px 32px', background: cfg.cor, color: 'white', border: 'none', borderRadius: 12, fontWeight: 800, fontSize: 16, cursor: 'pointer', display: 'inline-flex', alignItems: 'center', gap: 8 }}>
          Ir para Login <ArrowRight size={16} />
        </button>
      </div>
    </div>
  );

  const fotoOk = isFoto && !!form[passo.key];

  return (
    <div style={{ minHeight: '100vh', background: 'linear-gradient(160deg, #111111 0%, #111111 100%)', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', padding: 20 }}>
      <style>{`@keyframes spin{from{transform:rotate(0deg)}to{transform:rotate(360deg)}} @keyframes fadeIn{from{opacity:0;transform:translateY(12px)}to{opacity:1;transform:translateY(0)}}`}</style>

      <div style={{ display: 'inline-flex', alignItems: 'center', gap: 8, background: cfg.cor + '22', border: `1px solid ${cfg.cor}44`, color: cfg.cor === '#111111' ? '#e2e8f0' : cfg.cor, fontSize: 13, fontWeight: 700, padding: '6px 16px', borderRadius: 20, marginBottom: 24 }}>
        {cfg.emoji} {cfg.label}
      </div>

      <div style={{ maxWidth: isFoto ? 520 : 480, width: '100%' }}>

        {/* Barra de progresso */}
        <div style={{ background: '#111111', borderRadius: 4, height: 4, marginBottom: 32, overflow: 'hidden' }}>
          <div style={{ height: '100%', width: `${progresso}%`, background: cfg.cor, borderRadius: 4, transition: 'width 0.4s ease' }} />
        </div>

        {/* Card do passo */}
        <div key={passoAtual} style={{ background: 'white', borderRadius: 20, padding: '32px 28px', boxShadow: '0 24px 60px rgba(0,0,0,0.4)', animation: 'fadeIn 0.3s ease' }}>

          <div style={{ fontSize: 11, fontWeight: 700, color: '#94a3b8', textTransform: 'uppercase', letterSpacing: 1, marginBottom: 8 }}>
            {passoAtual + 1} de {totalPassos}
          </div>

          <h2 style={{ fontSize: isFoto ? 18 : 22, fontWeight: 900, color: '#111111', margin: '0 0 20px', lineHeight: 1.3 }}>
            {passo.label}
          </h2>

          {/* Foto KYC */}
          {isFoto && (
            <PastoFoto
              cor={cfg.cor}
              instrucao={passo.instrucao}
              validacaoTipo={passo.validacao_tipo}
              onCapturada={(url) => setVal(passo.key, url)}
              onRefazer={() => setVal(passo.key, null)}
            />
          )}

          {/* TERMO — o documento ABERTO na tela (o dono pediu que ele seja visualizado, não
              apenas referenciado por link). Rolagem própria para não empurrar o botão de
              avançar para fora da dobra em telas pequenas. */}
          {passo.tipo === 'termo' && termoDoPapel && (
            <div>
              <div style={{ fontSize: 13.5, fontWeight: 800, color: cfg.cor, marginBottom: 6 }}>{termoDoPapel.titulo}</div>
              <div style={{ border: '2px solid #e2e8f0', borderRadius: 12, padding: '14px 16px', maxHeight: 300, overflowY: 'auto', background: '#f8fafc' }}>
                <p style={{ fontSize: 12, color: '#475569', lineHeight: 1.6, margin: '0 0 12px' }}>{termoDoPapel.preambulo}</p>
                {termoDoPapel.clausulas.map((c, i) => (
                  <div key={i} style={{ marginBottom: 10 }}>
                    <div style={{ fontSize: 12.5, fontWeight: 800, color: cfg.cor }}>{c.t}</div>
                    <div style={{ fontSize: 12, color: '#334155', lineHeight: 1.6 }}>{c.d}</div>
                  </div>
                ))}
                <div style={{ fontSize: 11, color: '#94a3b8', marginTop: 8 }}>
                  Complementa os <a href="#/termos" target="_blank" rel="noreferrer" style={{ color: cfg.cor, fontWeight: 700 }}>Termos de Uso</a> e a <a href="#/privacidade" target="_blank" rel="noreferrer" style={{ color: cfg.cor, fontWeight: 700 }}>Política de Privacidade</a>. Versão {termoDoPapel.versao}.
                </div>
              </div>
              <label style={{ display: 'flex', gap: 9, alignItems: 'flex-start', marginTop: 14, cursor: 'pointer' }}>
                <input type="checkbox" checked={!!form.termo_aceito} onChange={e => setVal('termo_aceito', e.target.checked ? termoDoPapel.versao : '')}
                  style={{ marginTop: 3, width: 16, height: 16, cursor: 'pointer' }} />
                <span style={{ fontSize: 13, color: '#334155', lineHeight: 1.5 }}>{termoDoPapel.declaracao}</span>
              </label>
              {roleKey === 'advogado' && (
                <div style={{ marginTop: 14, borderTop: '1px solid #e2e8f0', paddingTop: 12 }}>
                  <div style={{ fontSize: 13, fontWeight: 800, color: cfg.cor }}>Programa de Parceiros — indicar e vender</div>
                  <p style={{ fontSize: 12, color: '#475569', lineHeight: 1.55, margin: '4px 0 8px' }}>
                    Como advogado parceiro você também pode indicar investidores e vender planos do BidPro, recebendo comissão pelas indicações.
                  </p>
                  <details style={{ fontSize: 12, color: '#334155' }}>
                    <summary style={{ cursor: 'pointer', fontWeight: 700, color: cfg.cor }}>Ler o Termo de Adesão do Programa de Parceiros (versão {TERMO_PARCEIRO_VERSAO})</summary>
                    <div style={{ border: '1px solid #e2e8f0', borderRadius: 10, padding: '10px 12px', maxHeight: 220, overflowY: 'auto', background: '#f8fafc', marginTop: 6 }}>
                      <p style={{ margin: '0 0 8px', lineHeight: 1.6 }}>{TERMO_PARCEIRO_PREAMBULO}</p>
                      {TERMO_PARCEIRO.map((c, i) => (
                        <div key={i} style={{ marginBottom: 8 }}>
                          <div style={{ fontWeight: 800 }}>{c.t}</div>
                          <div style={{ lineHeight: 1.6 }}>{c.d}</div>
                        </div>
                      ))}
                    </div>
                  </details>
                  <label style={{ display: 'flex', gap: 9, alignItems: 'flex-start', marginTop: 10, cursor: 'pointer' }}>
                    <input type="checkbox" checked={!!form.parceria_aceita} onChange={e => setVal('parceria_aceita', e.target.checked ? TERMO_PARCEIRO_VERSAO : '')}
                      style={{ marginTop: 3, width: 16, height: 16, cursor: 'pointer' }} />
                    <span style={{ fontSize: 13, color: '#334155', lineHeight: 1.5 }}>Li e concordo com o Termo de Adesão do Programa de Parceiros.</span>
                  </label>
                </div>
              )}
            </div>
          )}

          {/* Select */}
          {passo.tipo === 'select' && (
            <select value={form[passo.key] || ''} onChange={e => setVal(passo.key, e.target.value)}
              style={{ width: '100%', padding: '14px 16px', border: `2px solid ${erroPasso ? '#ef4444' : '#e2e8f0'}`, borderRadius: 12, fontSize: 15, color: '#111111', background: 'white', boxSizing: 'border-box', outline: 'none', cursor: 'pointer' }}>
              <option value="">Selecione...</option>
              {passo.opts.map(o => <option key={o} value={o}>{o}</option>)}
            </select>
          )}

          {/* Password */}
          {passo.tipo === 'password' && (
            <div style={{ position: 'relative' }}>
              <input type={showSenha ? 'text' : 'password'} value={form[passo.key] || ''} onChange={e => setVal(passo.key, e.target.value)} onKeyDown={handleKeyDown} placeholder={passo.placeholder} autoFocus
                style={{ width: '100%', padding: '14px 48px 14px 16px', border: `2px solid ${erroPasso ? '#ef4444' : '#e2e8f0'}`, borderRadius: 12, fontSize: 15, color: '#111111', background: 'white', boxSizing: 'border-box', outline: 'none' }} />
              <button type="button" onClick={() => setShowSenha(s => !s)}
                style={{ position: 'absolute', right: 14, top: '50%', transform: 'translateY(-50%)', background: 'none', border: 'none', cursor: 'pointer', color: '#94a3b8' }}>
                {showSenha ? <EyeOff size={18} /> : <Eye size={18} />}
              </button>
            </div>
          )}

          {/* Text / email */}
          {(passo.tipo === 'text' || passo.tipo === 'email') && (
            <input type={passo.tipo} value={form[passo.key] || ''} onChange={e => setVal(passo.key, aplicarMascara(passo.key, e.target.value))} onKeyDown={handleKeyDown} placeholder={passo.placeholder} autoFocus
              style={{ width: '100%', padding: '14px 16px', border: `2px solid ${erroPasso ? '#ef4444' : '#e2e8f0'}`, borderRadius: 12, fontSize: 15, color: '#111111', background: 'white', boxSizing: 'border-box', outline: 'none' }} />
          )}

          {/* Erro */}
          {erroPasso && (
            <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginTop: 8, fontSize: 13, color: '#dc2626', fontWeight: 600 }}>
              <AlertCircle size={14} /> {erroPasso}
            </div>
          )}

          {/* Navegação */}
          {passoAtual === totalPassos - 1 && <div style={{ marginTop: 18 }}>{captcha.widget}</div>}
          <div style={{ display: 'flex', gap: 10, marginTop: 24 }}>
            {passoAtual > 0 && (
              <button onClick={voltar}
                style={{ flex: 1, padding: '13px', background: '#f1f5f9', color: '#475569', border: 'none', borderRadius: 12, fontWeight: 700, fontSize: 15, cursor: 'pointer' }}>
                ← Voltar
              </button>
            )}
            {(!isFoto || fotoOk) && (
              <button onClick={avancar} disabled={enviando || (passoAtual === totalPassos - 1 && captcha.pendente)}
                style={{ flex: 2, padding: '13px', background: enviando ? '#94a3b8' : cfg.cor, color: 'white', border: 'none', borderRadius: 12, fontWeight: 800, fontSize: 15, cursor: enviando ? 'not-allowed' : 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 8 }}>
                {enviando ? <><Loader2 size={16} style={{ animation: 'spin 1s linear infinite' }} /> Criando conta…</>
                  : passoAtual === totalPassos - 1 ? <>Concluir <CheckCircle2 size={16} /></>
                  : <>Continuar <ArrowRight size={16} /></>}
              </button>
            )}
          </div>
        </div>

        {passoAtual === 0 && (
          <div style={{ marginTop: 20, padding: '14px 18px', background: cfg.cor + '18', border: `1px solid ${cfg.cor}33`, borderRadius: 12, fontSize: 13, color: '#e2e8f0', lineHeight: 1.6 }}>
            {cfg.descricao}
          </div>
        )}

        <p style={{ textAlign: 'center', marginTop: 20, fontSize: 12, color: '#475569' }}>
          Já tem conta?{' '}
          <span onClick={() => nav('/login')} style={{ color: '#60a5fa', cursor: 'pointer', fontWeight: 700 }}>Fazer login</span>
        </p>
      </div>
    </div>
  );
}
