import React, { useState, useEffect, useRef, useCallback } from 'react';
import { X, Send, Paperclip, Bot, Loader2, UserCheck, ArrowLeft, Plus, ChevronRight, Scale } from 'lucide-react';
import { supabase } from '../utils/supabase';
import { useAuth } from '../contexts/AuthContext';
import { apiCall } from '../utils/apiCall';
import { chatDisponivelPara } from '../utils/chatDisponivel';
import { ACEITA_DOCUMENTO } from '../utils/arquivo';
import { semMarkdown } from '../utils/semMarkdown';
import RespostasRapidas from './RespostasRapidas';

// Inatividade: avisar após 2min, fechar após 30min (em ms)
const AVISO_MS = 15 * 60 * 1000; // 07/11 (arena): 2 min era pressa — o cliente lendo um relatório levava "Ainda está por aqui?"
const FECHAR_MS = 30 * 60 * 1000;

// WhatsApp da empresa — PREENCHIDO SÓ quando a integração gerar o número (env
// VITE_WHATSAPP_NUMERO, formato internacional, só dígitos, ex.: 5571999999999).
// Enquanto vazio, a opção "Falar no WhatsApp" fica OCULTA (nada muda no chat atual);
// setar a env e redeployar faz o botão aparecer sozinho, sem mexer no código.
const WHATSAPP_NUMERO = String(import.meta.env.VITE_WHATSAPP_NUMERO || '').replace(/\D/g, '');

// Mapeia o role/plano do cliente para o segmento carimbado no chamado.
function segmentoDoRole(r) {
  if (r === 'explorador') return 'explorador';
  if (r === 'top2') return 'investidor';
  if (r === 'assessorado') return 'assessorado';
  if (r === 'clube') return 'clube';
  return 'outro';
}

const STATUS_LABEL = {
  aberto: 'Em aberto', aguardando_atendente: 'Aguardando atendente',
  em_atendimento: 'Em atendimento', finalizado: 'Finalizado',
};

// Marca "B" do BidPro (mesmo glifo do logo.svg). `quadrado` desenha o fundo azul.
function MarcaBP({ size = 30, quadrado = true }) {
  return (
    <svg width={size} height={size} viewBox="0 0 40 40" fill="none" aria-hidden="true">
      {quadrado && <rect width="40" height="40" rx="9" fill="#0D63DB" />}
      <path d="M10 8h12c4 0 7 2.5 7 6s-3 5.5-3 5.5 4 1.5 4 6c0 4-3.5 6.5-8 6.5H10V8z" fill="white" />
      <path d="M15 13h6c1.5 0 3 1 3 2.5S22.5 18 21 18h-6v-5z" fill="#0D63DB" />
      <path d="M15 23h7c2 0 3.5 1 3.5 2.8S24 28.5 22 28.5h-7V23z" fill="#0D63DB" />
      <path d="M26 9l6-1-4 6h4l-7 10 2-7h-4l3-8z" fill="#60a5fa" opacity="0.9" />
    </svg>
  );
}

export default function ChatSuporte() {
  const { user, role, effectiveRole, isLoggedIn, impersonate, roleSimulado, nome: nomePerfil } = useAuth();
  const [isOpen, setIsOpen] = useState(false);
  const [view, setView] = useState('lista'); // 'lista' | 'novo' | 'conversa'
  const [listaChamados, setListaChamados] = useState([]);
  const [ticket, setTicket] = useState(null);
  const [mensagens, setMensagens] = useState([]);
  const [texto, setTexto] = useState('');
  const [descricao, setDescricao] = useState('');
  const [enviando, setEnviando] = useState(false);
  const [loadingIA, setLoadingIA] = useState(false);
  const [carregando, setCarregando] = useState(false);
  const [anexos, setAnexos] = useState([]);
  const [precisaAtendente, setPrecisaAtendente] = useState(false);
  const [memoriaIA, setMemoriaIA] = useState('');
  // Com quem o cliente pode falar além da IA (06/11): a equipe sempre; o advogado quando o caso tem um.
  const [advogados, setAdvogados] = useState([]);
  const [canaisErro, setCanaisErro] = useState(false);
  const [destinoNovo, setDestinoNovo] = useState('ia'); // 'ia' | 'equipe' | caso_id do advogado
  const [erroCanal, setErroCanal] = useState('');
  const [naoLidas, setNaoLidas] = useState(0); // respostas de atendente ainda não vistas (badge do FAB)
  const fileRef = useRef();
  const msgEndRef = useRef();
  const avisoTimer = useRef(null);
  const fecharTimer = useRef(null);
  const avisouInatividade = useRef(false);
  const saudacaoChecada = useRef(false);

  const nomeUsuario = impersonate?.nome || nomePerfil || user?.user_metadata?.nome || user?.email?.split('@')[0] || 'Cliente';
  // No MODO SUPORTE o admin assume o papel do cliente, mas o chat NÃO deve aparecer (quem está
  // ali é o admin) — por isso `!impersonate`. Já na SIMULAÇÃO de papel o widget APARECE, e tem
  // de aparecer: ver o chat como o explorador vê é parte do que se foi validar.
  // Mesma pergunta da fonte única — terceira cópia da regra eliminada. Os efeitos que a usam já
  // exigem `user?.id` por conta própria, então aqui só interessa "é público do chat".
  const ehCliente = chatDisponivelPara({ isLoggedIn: true, role, impersonate });

  // SIMULAR É OLHAR, NUNCA ESCREVER (15/08).
  //
  // Desde que `role` passou a ser o papel EFETIVO, o admin simulando "explorador" satisfaz
  // `ehCliente` — e a saudação proativa dispararia contra o `user.id` DELE: criaria um chamado
  // de verdade, gravaria a mensagem e carimbaria `suporte_saudacao_em` na conta do admin. A
  // ferramenta de inspecionar produziria o dado que ela deveria só observar, e o carimbo ainda
  // bloquearia a saudação real dele por 30 dias.
  //
  // A conta continua sendo a do admin durante a simulação — trocar o papel não troca a linha do
  // banco. Então a única regra segura é: em simulação, nada que grave.
  const simulando = !!roleSimulado;


  useEffect(() => { msgEndRef.current?.scrollIntoView({ behavior: 'smooth' }); }, [mensagens]);
  useEffect(() => {
    if (isOpen && user) {
      // (Até 15/08 havia aqui um desvio para quando a saudação proativa montava a conversa
      // por conta própria. Ela não abre mais nada, então o widget sempre entra pela lista.)
      carregarLista();
      supabase.from('perfis').select('memoria_ia').eq('id', user.id).single()
        .then(({ data }) => { if (data?.memoria_ia) setMemoriaIA(data.memoria_ia); });
    }
  }, [isOpen, user?.id]);

  useEffect(() => {
    if (!isOpen || !user?.id) return;
    let vivo = true;
    // Falha aqui NÃO é "não tem advogado": a tela avisa, e a equipe continua disponível.
    apiCall('/api/atendimento-canal').then(async (r) => {
      const j = await r.json().catch(() => null);
      if (!vivo) return;
      if (!r.ok || !Array.isArray(j?.advogados)) { setCanaisErro(true); return; }
      setCanaisErro(false); setAdvogados(j.advogados);
    }).catch(() => { if (vivo) setCanaisErro(true); });
    return () => { vivo = false; };
  }, [isOpen, user?.id]);

  useEffect(() => {
    const handler = () => setIsOpen(true);
    window.addEventListener('tsn:open-chat', handler);
    return () => window.removeEventListener('tsn:open-chat', handler);
  }, []);


  // Badge "respondido": conta respostas de atendente ainda não vistas.
  const atualizarNaoLidas = useCallback(async () => {
    if (!user?.id || !ehCliente) return;
    const { data } = await supabase.rpc('suporte_respostas_nao_lidas');
    const n = Number(data) || 0;
    setNaoLidas(n);
    // Publica para o Header desenhar o MESMO número no item de menu do celular (15/08). O
    // contador continua tendo uma origem só; o que se espalha é a exibição.
    window.dispatchEvent(new CustomEvent('tsn:chat-nao-lidas', { detail: n }));
  }, [user?.id, ehCliente]);
  useEffect(() => { atualizarNaoLidas(); }, [atualizarNaoLidas]);

  // Realtime nos chamados do próprio cliente: ao chegar resposta, atualiza o BADGE.
  //
  // 15/08 — DEIXOU DE ABRIR O WIDGET SOZINHO, revertendo uma decisão anterior do dono ("abre
  // sinalizando que foi respondido") por decisão nova dele, com um caso concreto: o João criou
  // a conta e o chat tomou a TELA INTEIRA do celular (o painel é 100vw × 100dvh abaixo de
  // 480px). Ele achou que era erro do site — no primeiro contato com o produto.
  //
  // A regra passa a ser a do Instagram, nas palavras dele: "apenas um botãozinho em algum
  // local, com um número". Abrir sozinho é a única forma de aviso que o usuário não pode
  // recusar; o badge comunica o mesmo e devolve a ele a decisão de quando olhar.
  useEffect(() => {
    if (!user?.id || !ehCliente) return;
    const ch = supabase.channel(`fab-${user.id}`)
      .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'chamados', filter: `user_id=eq.${user.id}` }, () => atualizarNaoLidas())
      .subscribe();
    return () => supabase.removeChannel(ch);
  }, [user?.id, ehCliente, atualizarNaoLidas]);

  // Saudação PROATIVA mensal (só cliente): ao abrir o app, no máx. 1×/30 dias, o assistente
  // se apresenta e pergunta como está sendo a experiência / se há dificuldade.
  useEffect(() => {
    if (!isLoggedIn || !ehCliente || !user?.id || simulando || saudacaoChecada.current) return;
    saudacaoChecada.current = true;
    (async () => {
      const { data } = await supabase.from('perfis').select('suporte_saudacao_em').eq('id', user.id).maybeSingle();
      const last = data?.suporte_saudacao_em ? new Date(data.suporte_saudacao_em).getTime() : 0;
      if (Date.now() - last > 30 * 24 * 60 * 60 * 1000) {
        // 4,5 s deixavam a página assentar ANTES de abrir o painel. Como nada mais abre, o
        // atraso agora só evita competir com o carregamento inicial para acender o badge.
        setTimeout(() => { saudacaoProativa(); }, 4500);
      }
    })();
  }, [isLoggedIn, ehCliente, user?.id, simulando]);

  useEffect(() => {
    if (!ticket) return;
    const ch = supabase.channel(`chat-${ticket.id}`)
      .on('postgres_changes', {
        event: 'INSERT', schema: 'public', table: 'chamados_mensagens',
        filter: `chamado_id=eq.${ticket.id}`,
      }, p => setMensagens(prev => prev.find(m => m.id === p.new.id) ? prev : [...prev, p.new]))
      .on('postgres_changes', {
        event: 'UPDATE', schema: 'public', table: 'chamados',
        filter: `id=eq.${ticket.id}`,
      }, p => {
        setTicket(prev => prev ? { ...prev, ...p.new } : prev);
        // Desmonta timers quando atendente humano assume
        if (['em_atendimento', 'aguardando_atendente'].includes(p.new.status)) {
          clearTimeout(avisoTimer.current);
          clearTimeout(fecharTimer.current);
        }
      })
      .subscribe();
    return () => supabase.removeChannel(ch);
  }, [ticket?.id]);

  // Timers de inatividade — só atuam em chamados 'aberto' (IA respondendo)
  // Quando um atendente humano assumiu, timers são desarmados
  const resetTimers = useCallback(() => {
    clearTimeout(avisoTimer.current);
    clearTimeout(fecharTimer.current);
    avisouInatividade.current = false;
    if (!ticket) return;
    // Não arma timers se um humano já está envolvido
    if (['em_atendimento', 'aguardando_atendente'].includes(ticket.status)) return;

    avisoTimer.current = setTimeout(async () => {
      if (avisouInatividade.current) return;
      avisouInatividade.current = true;
      await supabase.from('chamados_mensagens').insert({
        chamado_id: ticket.id, autor_tipo: 'ia', autor_nome: 'Fred · Assistente BidPro',
        conteudo: 'Ainda está por aqui? Estou disponível para continuar ajudando. Se não houver resposta em 15 minutos, encerro este atendimento — é só me chamar de novo pelo botão Atendimento quando quiser.',
        anexos: [],
      });
    }, AVISO_MS);

    fecharTimer.current = setTimeout(async () => {
      // Só fecha se ainda estiver 'aberto' — nunca interrompe atendente humano
      // `.select()` prova o que mudou (forma 3): se o chamado já saiu de aberto/saudacao (ex.: foi para a
      // equipe e o realtime perdeu o evento), nada é fechado e nada de "encerrado" é dito ao cliente.
      // Chamado marcado como bug nunca fecha sozinho: é falha nossa à espera de correção.
      const { data: fechou } = await supabase.from('chamados').update({
        status: 'finalizado', atendente_nome: 'Sistema (inatividade)',
        atualizado_em: new Date().toISOString(),
      }).eq('id', ticket.id).in('status', ['aberto', 'saudacao']).or('tipo.is.null,tipo.neq.bug').select('id');
      if (fechou?.length) {
        await supabase.from('chamados_mensagens').insert({
          chamado_id: ticket.id, autor_tipo: 'ia', autor_nome: 'Fred · Assistente BidPro',
          conteudo: 'Este atendimento foi encerrado por falta de resposta. Quando precisar, é só me chamar de novo pelo botão Atendimento.',
          anexos: [],
        });
        setTicket(p => p ? { ...p, status: 'finalizado' } : p);
      }
    }, FECHAR_MS);
  }, [ticket?.id, ticket?.status]);

  useEffect(() => {
    return () => { clearTimeout(avisoTimer.current); clearTimeout(fecharTimer.current); };
  }, [ticket?.id]);

  // Mesma resposta que o Header usa para DECIDIR SE OFERECE o acesso — ver utils/chatDisponivel.
  if (!chatDisponivelPara({ isLoggedIn, role, impersonate })) return null;

  // Lista TODOS os atendimentos do cliente (abertos e finalizados)
  async function carregarLista() {
    setCarregando(true);
    const { data } = await supabase.from('chamados').select('*')
      .eq('user_id', user.id) // padrao-ok: o chat flutuante é do LOGADO (mensagem assinada por quem escreve); a visão do cliente sob suporte é MeusChamados/Atendimento
      // Conversa de WhatsApp continua NO WhatsApp: listada aqui, uma resposta pelo site não chegaria lá.
      .neq('canal', 'whatsapp')
      .order('atualizado_em', { ascending: false, nullsFirst: false })
      .order('criado_em', { ascending: false });
    const lista = data || [];
    setListaChamados(lista);
    // Sem nenhum atendimento ainda → já abre o formulário de nova dúvida
    setView(lista.length ? 'lista' : 'novo');
    setTicket(null); setMensagens([]); setPrecisaAtendente(false);
    setCarregando(false);
  }

  async function abrirChamado(c) {
    setCarregando(true);
    setTicket(c);
    const { data: msgs } = await supabase.from('chamados_mensagens').select('*')
      .eq('chamado_id', c.id).order('criado_em', { ascending: true });
    setMensagens(msgs || []);
    setPrecisaAtendente(false);
    setView('conversa');
    setCarregando(false);
    resetTimers();
    // Marca como visto pelo cliente → limpa o badge de "respondido" deste chamado.
    supabase.from('chamados').update({ cliente_visto_em: new Date().toISOString() }).eq('id', c.id)
      .then(() => atualizarNaoLidas());
  }

  // Saudação proativa mensal: cria um chamado 'proativo' com a mensagem de apresentação da IA
  // e ACENDE O BADGE do botão flutuante — sem abrir nada por cima do que a pessoa está fazendo.
  //
  // Antes ela abria o widget direto na conversa. No celular isso é a tela inteira, e foi como
  // o João conheceu a plataforma: cadastrou, esperou 4,5 s e levou um painel em cheio, que ele
  // leu como erro. A mensagem continua sendo criada e continua esperando por ele; o que muda é
  // que agora ele escolhe a hora de abrir.
  async function saudacaoProativa() {
    if (!user?.id) return;
    const { data: novo } = await supabase.from('chamados').insert({
      user_id: user.id, user_email: user.email, user_nome: nomeUsuario, // padrao-ok: chamado do PRÓPRIO logado (chat flutuante), nunca em nome de terceiro
      titulo: 'Como está sendo sua experiência?', segmento: segmentoDoRole(effectiveRole), origem: 'proativo',
      // 18/08: NÓS começarmos a conversa não abre chamado. Antes nascia 'aberto' (default da
      // coluna) e entrava na fila do atendimento: 27 dos 27 "abertos" eram esta saudação, com
      // ZERO mensagem do cliente, cada uma "aberta há N dias" contando de quando NÓS falamos.
      // `saudacao` não é fila, não tem SLA. O gatilho `promove_saudacao` no banco promove para
      // 'aberto' no instante em que o cliente responde — e o relógio começa ALI.
      status: 'saudacao',
    }).select().single();
    if (!novo) return;
    const saud = `Oi, ${nomeUsuario}! 👋 Sou o Fred, assistente virtual do BidPro Brasil. Passei para saber: está gostando de navegar pela plataforma? Está conseguindo achar tudo que precisa, ou esbarrou em alguma dificuldade?\n\nSe algo não estiver funcionando como esperado, me conta (pode colar um print aqui com Ctrl+V que eu ajudo na hora 🙂). E sempre que precisar, é só clicar neste botãozinho aqui embaixo que eu te atendo.`;
    const ins = await supabase.from('chamados_mensagens').insert({
      chamado_id: novo.id, autor_tipo: 'ia', autor_nome: 'Fred · Assistente BidPro', conteudo: saud, anexos: [],
    });
    // Sem a mensagem gravada o chamado fica MUDO: o badge acende e a conversa abre vazia.
    // Antes o resultado do insert ia para uma variável que a tela usava; agora ninguém o
    // consome, então é aqui que a falha tem de aparecer em vez de sumir.
    if (ins.error) { console.error('[chat] saudação NÃO gravada', ins.error.message); return; }
    await supabase.from('perfis').update({ suporte_saudacao_em: new Date().toISOString() }).eq('id', user.id);
    // NÃO abre, NÃO troca de view e NÃO fixa o ticket: se fixasse, o próximo clique no botão
    // cairia direto nesta conversa em vez da lista, e a pessoa perderia os outros chamados.
    // O badge é a única sinalização — e ele vem do banco (`suporte_respostas_nao_lidas`, que
    // desde 15/08 conta também a mensagem da IA), não de um contador local que poderia
    // divergir do que existe de fato.
    await atualizarNaoLidas();
  }

  async function chamarCanal(corpo) {
    const r = await apiCall('/api/atendimento-canal', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(corpo) });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(j.error || `HTTP ${r.status}`);
    return j;
  }

  async function abrirComPessoa() {
    setEnviando(true); setErroCanal('');
    try {
      const j = await chamarCanal({ acao: 'abrir', mensagem: descricao, anexos,
        destino: destinoNovo === 'equipe' ? 'equipe' : 'advogado', caso_id: destinoNovo === 'equipe' ? undefined : destinoNovo });
      setDescricao(''); setAnexos([]); setDestinoNovo('ia');
      await abrirChamado(j.chamado);
      if (j.aviso) setErroCanal(j.aviso);
    } catch (e) { setErroCanal(e.message); }
    setEnviando(false);
  }

  async function transferir(destino, casoId) {
    if (!ticket) return;
    setEnviando(true); setErroCanal('');
    try {
      const j = await chamarCanal({ acao: 'transferir', chamado_id: ticket.id, destino, caso_id: casoId });
      setPrecisaAtendente(false);
      await abrirChamado(j.chamado);
      if (j.aviso) setErroCanal(j.aviso);
    } catch (e) { setErroCanal(e.message); }
    setEnviando(false);
  }

  async function criarChamado() {
    if (!descricao.trim()) return;
    if (destinoNovo !== 'ia') return abrirComPessoa();
    setEnviando(true); setErroCanal('');
    const { data: novo, error: eNovo } = await supabase.from('chamados').insert({
      user_id: user.id, user_email: user.email, user_nome: nomeUsuario, // padrao-ok: chamado do PRÓPRIO logado (chat flutuante), nunca em nome de terceiro
      titulo: descricao.slice(0, 80), segmento: segmentoDoRole(effectiveRole),
    }).select().single();
    // 07/11: falha aqui era silenciosa — o botão parava de girar e nada acontecia. O texto fica no campo.
    if (!novo) {
      console.error('[chat] chamado não criado', eNovo?.message);
      setErroCanal('Não consegui registrar sua mensagem agora. Ela continua no campo: tente enviar de novo.');
      setEnviando(false); return;
    }
    setTicket(novo);
    const { data: msg, error: eMsg } = await supabase.from('chamados_mensagens').insert({
      chamado_id: novo.id, autor_id: user.id, autor_nome: nomeUsuario,
      autor_tipo: 'cliente', conteudo: descricao, anexos,
    }).select().single();
    if (!msg) {
      console.error('[chat] mensagem não gravada', eMsg?.message);
      setErroCanal('Não consegui registrar sua mensagem agora. Ela continua no campo: tente enviar de novo.');
      setEnviando(false); return;
    }
    const msgs = [msg];
    setMensagens(msgs);
    setView('conversa');
    setDescricao(''); setAnexos([]);
    resetTimers();
    await dispararIA(novo, msgs);
    setEnviando(false);
  }

  // `opcao` = clique num botão de resposta rápida (Sim/Não, 23/11): envia o texto do botão sem mexer no rascunho.
  async function enviarMensagem(opcao) {
    const rapida = typeof opcao === 'string' ? opcao : null;
    if ((!rapida && !texto.trim() && !anexos.length) || !ticket) return;
    if (ticket.status === 'finalizado') return;
    setEnviando(true); setErroCanal('');
    setPrecisaAtendente(false);
    const { data: msg, error: eMsg } = await supabase.from('chamados_mensagens').insert({
      chamado_id: ticket.id, autor_id: user.id, autor_nome: nomeUsuario,
      autor_tipo: 'cliente', conteudo: rapida || texto || '[anexo]', anexos: rapida ? [] : anexos,
    }).select().single();
    // 07/11: sem isto o texto era apagado e a IA chamada com a conversa velha, sem aviso nenhum.
    if (!msg) {
      console.error('[chat] mensagem não gravada', eMsg?.message);
      setErroCanal('Não consegui enviar sua mensagem. Ela continua no campo: tente de novo.');
      setEnviando(false); return;
    }
    const novaLista = [...mensagens, msg];
    setMensagens(novaLista);
    if (!rapida) { setTexto(''); setAnexos([]); }
    resetTimers();
    // Conversa com o advogado: a mensagem nova segue por e-mail. Falha precisa aparecer ao cliente.
    if (ticket.tipo === 'juridico_cliente' && msg) {
      setErroCanal('');
      chamarCanal({ acao: 'encaminhar', chamado_id: ticket.id, mensagem_id: msg.id }).catch((e) => setErroCanal(e.message));
    }
    // Só aciona IA se não houver atendente humano ou solicitação pendente
    if (!['em_atendimento', 'aguardando_atendente'].includes(ticket.status)) {
      await dispararIA(ticket, novaLista);
    }
    setEnviando(false);
  }

  async function dispararIA(tk, msgs) {
    setLoadingIA(true);
    try {
      // 07/11: com `chamado_id` o SERVIDOR grava a resposta e, se a IA escalar ou falhar, passa o chamado à
      // equipe na mesma requisição — não depende mais desta aba continuar aberta.
      const res = await apiCall('/api/chat-suporte', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ chamado_id: tk.id, mensagens: msgs, memoria: memoriaIA }),
      });
      // Resposta de erro (429, 401, 500) chegava como `resposta` indefinida e o cliente ficava sem nada.
      if (!res.ok) throw new Error(`chat-suporte HTTP ${res.status}`);
      const j = await res.json();
      if (j.gravado || j.chamado) {
        if (j.chamado) setTicket(j.chamado);
        if (j.chamado?.status === 'aguardando_atendente') {
          setPrecisaAtendente(false);
          clearTimeout(avisoTimer.current); clearTimeout(fecharTimer.current);
        }
        // A resposta também chega pelo realtime; reler aqui é a garantia. Falha de leitura não apaga a conversa na tela.
        const { data: atuais, error: eLer } = await supabase.from('chamados_mensagens').select('*').eq('chamado_id', tk.id).order('criado_em', { ascending: true });
        if (eLer) console.error('[chat] releitura da conversa falhou', eLer.message);
        else if (atuais) setMensagens(atuais);
        setLoadingIA(false);
        return;
      }
      const { resposta, escalar, bug } = j;
      if (!resposta) throw new Error('IA sem resposta');
      const { error: eIa } = await supabase.from('chamados_mensagens').insert({
        chamado_id: tk.id, autor_tipo: 'ia',
        autor_nome: 'Fred · Assistente BidPro', conteudo: resposta, anexos: [], ...(j.opcoes ? { opcoes: j.opcoes } : {}),
      });
      if (eIa) console.error('[chat] resposta da IA não gravada', eIa.message);
      if (escalar) {
        // Falha detectada → marca o chamado como 'bug' ANTES de passar à equipe (paraEquipe preserva o tipo).
        if (bug) {
          const { error: eB } = await supabase.from('chamados').update({ tipo: 'bug', atualizado_em: new Date().toISOString() }).eq('id', tk.id);
          if (eB) console.error('[chat] marca de bug não gravada', eB.message);
        }
        await passarParaEquipe(tk);
      }
    } catch (e) {
      console.error('[chat] IA falhou', e?.message);
      await supabase.from('chamados_mensagens').insert({
        chamado_id: tk.id, autor_tipo: 'ia', autor_nome: 'Fred · Assistente BidPro',
        conteudo: 'Não consegui processar sua mensagem no momento. Passei a sua conversa para a nossa equipe.',
        anexos: [],
      });
      await passarParaEquipe(tk);
    }
    setLoadingIA(false);
  }

  // ESCALADA DE VERDADE (07/11). Antes, `[[ESCALAR]]`/`[[BUG]]` e a falha da IA só ligavam o botão "Equipe":
  // a IA dizia "um especialista vai responder", ninguém era avisado, e em 30 min o timer de inatividade
  // fechava o chamado. Agora a passagem é feita no servidor (status `aguardando_atendente` + e-mail à equipe),
  // que é o mesmo caminho do botão. Se o servidor falhar, o botão continua aceso e o erro aparece.
  async function passarParaEquipe(tk) {
    try {
      const j = await chamarCanal({ acao: 'transferir', chamado_id: tk.id, destino: 'equipe' });
      setPrecisaAtendente(false);
      if (j?.chamado) setTicket(j.chamado);
      clearTimeout(avisoTimer.current); clearTimeout(fecharTimer.current);
    } catch (e) {
      console.error('[chat] passagem automática à equipe falhou', e?.message);
      setPrecisaAtendente(true);
      setErroCanal('Não consegui chamar a equipe automaticamente. Toque em "Equipe de atendimento" para tentar de novo.');
    }
  }

  async function encerrarAtendimento() {
    if (!ticket) return;
    await supabase.from('chamados').update({
      status: 'finalizado', atendente_nome: 'Auto-resolvido',
      atualizado_em: new Date().toISOString(),
    }).eq('id', ticket.id);
    await supabase.from('chamados_mensagens').insert({
      chamado_id: ticket.id, autor_tipo: 'ia', autor_nome: 'Fred · Assistente BidPro',
      conteudo: 'Ótimo! Fico feliz em ter ajudado. Este atendimento foi encerrado. Se tiver mais dúvidas, estarei por aqui.',
      anexos: [],
    });
    setTicket(p => p ? { ...p, status: 'finalizado' } : p);
    clearTimeout(avisoTimer.current);
    clearTimeout(fecharTimer.current);
    // Gera resumo em background para memória futura
    if (user?.id) apiCall('/api/resumir-ticket', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ticketId: ticket.id, userId: user.id }) });
  }

  function handlePaste(e) {
    for (const item of e.clipboardData?.items || []) {
      if (item.type.startsWith('image/')) {
        e.preventDefault();
        const reader = new FileReader();
        reader.onload = ev => setAnexos(p => [...p, { tipo: 'imagem', url: ev.target.result, nome: 'screenshot.png' }]);
        reader.readAsDataURL(item.getAsFile());
      }
    }
  }

  function handleFile(e) {
    const file = e.target.files?.[0]; if (!file) return;
    // O anexo vai em base64 dentro da própria mensagem: arquivo grande derrubava o envio inteiro (07/11).
    if (file.size > 3 * 1024 * 1024) {
      setErroCanal('Arquivo acima de 3 MB. Mande um print da tela ou um arquivo menor.');
      e.target.value = ''; return;
    }
    const reader = new FileReader();
    reader.onload = ev => setAnexos(p => [...p, { tipo: file.type.startsWith('image/') ? 'imagem' : 'arquivo', url: ev.target.result, nome: file.name }]);
    reader.readAsDataURL(file);
    e.target.value = '';
  }

  const fmtHora = d => new Date(d).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });

  const AvatarIA = () => (
    <div style={{ width: 20, height: 20, borderRadius: '50%', background: '#0D63DB', display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>
      <Bot size={11} color="white" />
    </div>
  );

  const isFinalizado = ticket?.status === 'finalizado';

  return (
    <>
      {/* Botão flutuante, círculo no tema do header (preto) com a marca B */}
      {/* O BOTÃO FLUTUANTE SAIU DE VEZ (15/08, decisão do dono: "fica melhor e muito
          profissional" como tópico de menu, "também no desktop").

          No celular ele cobria o conteúdo e disputava o rodapé com a barra de ações; no
          desktop era um elemento solto, fora da navegação. O acesso agora é o item
          "Assistente" do Header — nas duas larguras —, que carrega o mesmo número de não
          lidas. Quem abre o painel continua sendo o evento `tsn:open-chat`, então os
          botões espalhados em Checkout, Consultor e LeiloeiroPortal seguem funcionando
          sem alteração. */}

      {/* Widget de chat.
          `100vw × 100dvh` no celular fazia o painel cobrir a tela SEM SOBRA — e uma folha
          branca de borda a borda não se parece com um painel, se parece com a página tendo
          quebrado. Foi assim que o João leu (o chat ainda abria sozinho na época). Agora
          sobram 64px no topo: a tela por trás aparece, e a coisa se lê como algo ABERTO POR
          CIMA do app, que é o que ela é — inclusive dizendo, sem texto, que dá para fechar. */}
      {isOpen && (
        <div style={{ position: 'fixed', bottom: 0, right: 0, zIndex: 9990,
          width: 'min(420px, 100vw)', height: 'min(620px, calc(100dvh - 64px))',
          background: 'white',
          borderRadius: window.innerWidth < 480 ? '20px 20px 0 0' : 20,
          boxShadow: '0 16px 56px rgba(0,0,0,0.25)',
          display: 'flex', flexDirection: 'column', overflow: 'hidden',
          margin: window.innerWidth < 480 ? 0 : '0 16px 16px 0',
        }}>

          {/* Header */}
          <div style={{ background: 'linear-gradient(135deg,#1e3a5f,#0D63DB)', padding: '14px 18px', display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexShrink: 0 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
              {view !== 'lista' && (
                <button onClick={() => carregarLista()} title="Voltar aos meus atendimentos"
                  style={{ background: 'none', border: 'none', color: 'white', cursor: 'pointer', padding: 2, display: 'flex', alignItems: 'center' }}>
                  <ArrowLeft size={18} />
                </button>
              )}
              <div style={{ width: 36, height: 36, borderRadius: '50%', background: 'rgba(255,255,255,0.15)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                <Bot size={19} color="white" />
              </div>
              <div>
                <div style={{ color: 'white', fontWeight: 800, fontSize: 14 }}>Suporte BidPro Brasil</div>
                <div style={{ color: '#93c5fd', fontSize: 11 }}>
                  {view === 'conversa' && ticket ? (isFinalizado ? 'Atendimento encerrado' : `Chamado #${ticket.id.slice(0, 8).toUpperCase()}`)
                    : view === 'novo' ? 'Nova dúvida'
                    : 'Meus atendimentos'}
                </div>
              </div>
            </div>
            <div style={{ display: 'flex', gap: 6 }}>
              <button onClick={() => setIsOpen(false)} style={{ background: 'none', border: 'none', color: 'rgba(255,255,255,0.75)', cursor: 'pointer', padding: 4, display: 'flex', alignItems: 'center' }}>
                <X size={18} />
              </button>
            </div>
          </div>

          {carregando ? (
            <div style={{ flex: 1, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 40 }}>
              <Loader2 size={22} color="#0D63DB" style={{ animation: 'spin 1s linear infinite' }} />
            </div>
          ) : view === 'lista' ? (
            /* Lista de todos os atendimentos do cliente */
            <div style={{ flex: 1, display: 'flex', flexDirection: 'column', overflow: 'hidden' }}>
              <div style={{ padding: '12px 16px', flexShrink: 0 }}>
                <button onClick={() => { setDescricao(''); setAnexos([]); setView('novo'); }}
                  style={{ width: '100%', padding: '10px', background: '#0D63DB', color: 'white', border: 'none', borderRadius: 10, fontWeight: 700, fontSize: 13, cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 6 }}>
                  <Plus size={15} /> Nova dúvida
                </button>
              </div>
              <div style={{ flex: 1, overflowY: 'auto', padding: '0 12px 12px' }}>
                {listaChamados.length === 0 ? (
                  <p style={{ textAlign: 'center', color: '#94a3b8', fontSize: 13, padding: '24px 12px' }}>Você ainda não tem atendimentos.</p>
                ) : listaChamados.map(c => {
                  const fin = c.status === 'finalizado';
                  return (
                    <button key={c.id} onClick={() => abrirChamado(c)}
                      style={{ width: '100%', textAlign: 'left', background: 'white', border: '1px solid #e2e8f0', borderRadius: 12, padding: '11px 13px', marginBottom: 8, cursor: 'pointer', display: 'flex', alignItems: 'center', gap: 10 }}
                      onMouseEnter={e => e.currentTarget.style.background = '#f8fafc'}
                      onMouseLeave={e => e.currentTarget.style.background = 'white'}>
                      <div style={{ flex: 1, minWidth: 0 }}>
                        <div style={{ fontSize: 13, fontWeight: 700, color: '#111111', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{c.titulo || 'Atendimento'}</div>
                        <div style={{ fontSize: 11, marginTop: 3, display: 'flex', alignItems: 'center', gap: 6 }}>
                          <span style={{ fontWeight: 700, color: fin ? '#64748b' : '#15803d' }}>{STATUS_LABEL[c.status] || c.status}</span>
                          <span style={{ color: '#cbd5e1' }}>·</span>
                          <span style={{ color: '#94a3b8' }}>{new Date(c.atualizado_em || c.criado_em).toLocaleDateString('pt-BR', { day: '2-digit', month: 'short' })}</span>
                        </div>
                      </div>
                      <ChevronRight size={16} color="#cbd5e1" />
                    </button>
                  );
                })}
              </div>
            </div>
          ) : view === 'novo' ? (
            /* Formulário novo chamado */
            <div style={{ padding: 20, flexShrink: 0 }}>
              <p style={{ fontSize: 13, color: '#475569', margin: '0 0 14px', lineHeight: 1.6 }}>
                Olá, <strong style={{ color: '#111111' }}>{nomeUsuario}</strong>! Como posso ajudar?
              </p>
              {/* 22/11 (dono): o atendimento é PELO WHATSAPP — a conversa chega à equipe na tela de
                  Atendimento. O código BP-xxxxxxxx (8 primeiros hex do id) vai na 1ª mensagem para a
                  conversa cair já ligada ao cadastro, mesmo que o WhatsApp seja outro número. */}
              {WHATSAPP_NUMERO && (
                <>
                  <a href={`https://wa.me/${WHATSAPP_NUMERO}?text=${encodeURIComponent(`Olá! Sou ${nomeUsuario || 'cliente'} (código BP-${String(user?.id || '').replace(/-/g, '').slice(0, 8)}). ${descricao.trim() ? descricao.trim().slice(0, 500) : 'Preciso de ajuda.'}`)}`}
                    target="_blank" rel="noreferrer"
                    style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 8, width: '100%', padding: '12px', background: '#25D366', color: 'white', borderRadius: 10, fontWeight: 800, fontSize: 14, textDecoration: 'none', boxSizing: 'border-box' }}>
                    🟢 Abrir atendimento no WhatsApp
                  </a>
                  <p style={{ fontSize: 11, color: '#64748b', margin: '6px 0 0', textAlign: 'center' }}>Resposta rápida pela nossa assistente e, quando precisar, pela equipe — no seu WhatsApp.</p>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8, margin: '14px 0 10px' }}>
                    <div style={{ flex: 1, height: 1, background: '#e2e8f0' }} />
                    <span style={{ fontSize: 11, color: '#94a3b8', fontWeight: 600 }}>ou escreva por aqui</span>
                    <div style={{ flex: 1, height: 1, background: '#e2e8f0' }} />
                  </div>
                </>
              )}
              <div style={{ fontSize: 11, fontWeight: 700, color: '#64748b', marginBottom: 6 }}>Falar com</div>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginBottom: 12 }}>
                {[{ k: 'ia', rotulo: 'Fred, assistente (resposta imediata)' }, ...advogados.map(a => ({ k: a.caso_id, rotulo: `${a.nome} · ${a.imovel}`.slice(0, 60), adv: true })), { k: 'equipe', rotulo: 'Equipe de atendimento' }].map(o => (
                  <button key={o.k} onClick={() => setDestinoNovo(o.k)}
                    style={{ display: 'flex', alignItems: 'center', gap: 5, padding: '6px 10px', borderRadius: 8, fontSize: 12, fontWeight: 700, cursor: 'pointer',
                      border: destinoNovo === o.k ? '1px solid #0D63DB' : '1px solid #e2e8f0', background: destinoNovo === o.k ? '#eff6ff' : 'white', color: destinoNovo === o.k ? '#0D63DB' : '#475569' }}>
                    {o.adv ? <Scale size={12} /> : o.k === 'equipe' ? <UserCheck size={12} /> : <Bot size={12} />} {o.rotulo}
                  </button>
                ))}
              </div>
              {canaisErro && <p style={{ fontSize: 11, color: '#92400e', margin: '0 0 10px' }}>Não consegui verificar o advogado do seu caso agora. A equipe de atendimento pode ajudar.</p>}
              {erroCanal && <p style={{ fontSize: 12, color: '#b91c1c', fontWeight: 600, margin: '0 0 10px' }}>{erroCanal}</p>}
              <textarea
                value={descricao} onChange={e => setDescricao(e.target.value)} onPaste={handlePaste}
                placeholder="Descreva sua dúvida ou problema..."
                rows={5}
                style={{ width: '100%', padding: '10px 12px', border: '1px solid #e2e8f0', borderRadius: 10, fontSize: 13, resize: 'none', boxSizing: 'border-box', outline: 'none', fontFamily: 'inherit', lineHeight: 1.5 }}
              />
              {anexos.length > 0 && (
                <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginTop: 8 }}>
                  {anexos.map((a, i) => (
                    <div key={i} style={{ position: 'relative' }}>
                      {a.tipo === 'imagem'
                        ? <img src={a.url} alt={a.nome} style={{ width: 56, height: 56, objectFit: 'cover', borderRadius: 8, border: '2px solid #e2e8f0' }} />
                        : <div style={{ width: 56, height: 56, background: '#f1f5f9', borderRadius: 8, display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 9, color: '#64748b', fontWeight: 600, textAlign: 'center', padding: 4 }}>{a.nome.slice(0, 10)}</div>}
                      <button onClick={() => setAnexos(p => p.filter((_, j) => j !== i))}
                        style={{ position: 'absolute', top: -4, right: -4, background: '#ef4444', color: 'white', border: 'none', borderRadius: '50%', width: 16, height: 16, fontSize: 10, cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 0 }}>×</button>
                    </div>
                  ))}
                </div>
              )}
              <div style={{ display: 'flex', gap: 8, marginTop: 12 }}>
                <button onClick={() => fileRef.current?.click()}
                  style={{ padding: '9px 12px', background: '#f1f5f9', border: 'none', borderRadius: 8, color: '#64748b', cursor: 'pointer', display: 'flex', alignItems: 'center', gap: 5, fontSize: 12, fontWeight: 600 }}>
                  <Paperclip size={13} /> Anexar
                </button>
                <button onClick={criarChamado} disabled={!descricao.trim() || enviando}
                  style={{ flex: 1, padding: '9px', background: '#0D63DB', color: 'white', border: 'none', borderRadius: 8, fontWeight: 700, fontSize: 13, cursor: (!descricao.trim() || enviando) ? 'not-allowed' : 'pointer', opacity: (!descricao.trim() || enviando) ? 0.6 : 1, display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 6 }}>
                  {enviando ? <Loader2 size={14} style={{ animation: 'spin 1s linear infinite' }} /> : <Send size={14} />} Enviar
                </button>
              </div>
              <input ref={fileRef} type="file" accept={ACEITA_DOCUMENTO} style={{ display: 'none' }} onChange={handleFile} />
              <p style={{ fontSize: 10, color: '#94a3b8', marginTop: 8, textAlign: 'center', marginBottom: 0 }}>Ctrl+V para colar prints de tela</p>
            </div>
          ) : (
            /* Conversa ativa */
            <>
              <div style={{ flex: 1, overflowY: 'auto', padding: '14px 14px 8px', display: 'flex', flexDirection: 'column', gap: 10, minHeight: 240, maxHeight: 360 }}>
                {mensagens.map(m => (
                  <div key={m.id} style={{ display: 'flex', flexDirection: 'column', alignItems: m.autor_tipo === 'cliente' ? 'flex-end' : 'flex-start' }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 5, marginBottom: 3 }}>
                      {m.autor_tipo !== 'cliente' && <AvatarIA />}
                      <span style={{ fontSize: 10, color: '#94a3b8' }}>
                        {m.autor_tipo === 'ia' ? 'Fred · Assistente BidPro'
                          : m.autor_tipo === 'atendente' ? (m.autor_nome || 'Equipe BidPro')
                          : m.autor_tipo === 'sistema' ? 'Sistema'
                          : 'Você'} · {fmtHora(m.criado_em)}
                      </span>
                    </div>
                    <div style={{
                      maxWidth: '85%', padding: '9px 13px',
                      borderRadius: m.autor_tipo === 'cliente' ? '14px 14px 4px 14px' : '4px 14px 14px 14px',
                      background: m.autor_tipo === 'cliente' ? '#0D63DB'
                        : m.autor_tipo === 'atendente' ? '#f0fdf4'
                        : m.autor_nome === 'Sistema' ? '#fef3c7'
                        : '#f0f9ff',
                      color: m.autor_tipo === 'cliente' ? 'white' : '#111111',
                      fontSize: 13, lineHeight: 1.55,
                      border: m.autor_tipo !== 'cliente' ? `1px solid ${m.autor_tipo === 'atendente' ? '#86efac' : m.autor_nome === 'Sistema' ? '#fde68a' : '#bae6fd'}` : 'none',
                      fontStyle: m.autor_nome === 'Sistema' ? 'italic' : 'normal',
                      whiteSpace: 'pre-wrap', overflowWrap: 'break-word',
                    }}>
                      {m.autor_tipo === 'ia' ? semMarkdown(m.conteudo) : m.conteudo}
                      {/* audio_wa (12/12): referência interna para a equipe ouvir no Atendimento; aqui a fala já vem no texto. */}
                      {(m.anexos || []).filter((a) => !/_wa$/.test(a.tipo || '')).length > 0 && (
                        <div style={{ marginTop: 6 }}>
                          {m.anexos.filter((a) => !/_wa$/.test(a.tipo || '')).map((a, i) => a.tipo === 'imagem'
                            ? <img key={i} src={a.url} alt={a.nome} style={{ maxWidth: 160, display: 'block', marginTop: 4, borderRadius: 6 }} />
                            : <a key={i} href={a.url} download={a.nome} style={{ display: 'block', marginTop: 4, fontSize: 11, color: m.autor_tipo === 'cliente' ? 'rgba(255,255,255,0.85)' : '#0D63DB', textDecoration: 'underline' }}>{a.nome}</a>
                          )}
                        </div>
                      )}
                    </div>
                  </div>
                ))}
                <RespostasRapidas mensagens={mensagens} bloqueado={isFinalizado || loadingIA || enviando} onEscolher={enviarMensagem} />
                {loadingIA && (
                  <div style={{ display: 'flex', alignItems: 'center', gap: 6, color: '#64748b', fontSize: 12 }}>
                    <AvatarIA />
                    <div style={{ display: 'flex', gap: 3, alignItems: 'center' }}>
                      {[0, 1, 2].map(i => (
                        <span key={i} style={{ width: 5, height: 5, borderRadius: '50%', background: '#93c5fd', display: 'inline-block', animation: `bounce 1.2s ease-in-out ${i * 0.2}s infinite` }} />
                      ))}
                    </div>
                  </div>
                )}
                <div ref={msgEndRef} />
              </div>

              {/* Falar com uma pessoa: a qualquer momento depois da resposta da IA (cláusula de comunicação do termo). */}
              {!isFinalizado && ['aberto', 'saudacao'].includes(ticket?.status) && (precisaAtendente || mensagens.some(m => m.autor_tipo === 'ia')) && (
                <div style={{ padding: '10px 14px', background: '#fef3c7', borderTop: '1px solid #fde68a', flexShrink: 0 }}>
                  <div style={{ fontSize: 12, color: '#92400e', marginBottom: 6 }}>Prefere falar com uma pessoa?</div>
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                    {advogados.map(a => (
                      <button key={a.caso_id} disabled={enviando} onClick={() => transferir('advogado', a.caso_id)}
                        style={{ display: 'flex', alignItems: 'center', gap: 5, padding: '6px 10px', background: '#0D63DB', color: 'white', border: 'none', borderRadius: 8, fontWeight: 700, fontSize: 12, cursor: 'pointer' }}>
                        <Scale size={13} /> {`${a.nome} · ${a.imovel}`.slice(0, 50)}
                      </button>
                    ))}
                    <button disabled={enviando} onClick={() => transferir('equipe')}
                      style={{ display: 'flex', alignItems: 'center', gap: 5, padding: '6px 10px', background: '#d97706', color: 'white', border: 'none', borderRadius: 8, fontWeight: 700, fontSize: 12, cursor: 'pointer' }}>
                      <UserCheck size={13} /> Equipe de atendimento
                    </button>
                  </div>
                </div>
              )}
              {erroCanal && <div style={{ padding: '8px 14px', fontSize: 12, color: '#b91c1c', fontWeight: 600, flexShrink: 0 }}>{erroCanal}</div>}

              {/* Banner atendimento encerrado */}
              {isFinalizado && (
                <div style={{ padding: '10px 14px', background: '#f0fdf4', borderTop: '1px solid #86efac', fontSize: 12, color: '#166534', textAlign: 'center' }}>
                  ✅ Atendimento encerrado, abra um novo chamado se precisar de mais ajuda
                </div>
              )}

              {/* Botões de ação rápida quando não finalizado */}
              {!isFinalizado && !loadingIA && mensagens.some(m => m.autor_tipo === 'ia') && (
                <div style={{ padding: '6px 12px 0', display: 'flex', gap: 6 }}>
                  <button onClick={encerrarAtendimento}
                    style={{ flex: 1, padding: '6px 10px', background: '#f0fdf4', border: '1px solid #86efac', borderRadius: 8, color: '#166534', fontSize: 11, fontWeight: 700, cursor: 'pointer' }}>
                    ✅ Problema resolvido
                  </button>
                </div>
              )}

              {/* Preview anexos */}
              {anexos.length > 0 && (
                <div style={{ display: 'flex', gap: 5, padding: '6px 14px 0', flexWrap: 'wrap' }}>
                  {anexos.map((a, i) => (
                    <div key={i} style={{ position: 'relative' }}>
                      {a.tipo === 'imagem'
                        ? <img src={a.url} alt={a.nome} style={{ width: 44, height: 44, objectFit: 'cover', borderRadius: 6, border: '2px solid #e2e8f0' }} />
                        : <div style={{ padding: '3px 6px', background: '#f1f5f9', borderRadius: 6, fontSize: 9, color: '#64748b', fontWeight: 600 }}>{a.nome.slice(0, 12)}</div>}
                      <button onClick={() => setAnexos(p => p.filter((_, j) => j !== i))}
                        style={{ position: 'absolute', top: -4, right: -4, background: '#ef4444', color: 'white', border: 'none', borderRadius: '50%', width: 14, height: 14, fontSize: 9, cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 0 }}>×</button>
                    </div>
                  ))}
                </div>
              )}

              {/* Input */}
              {!isFinalizado && (
                <div style={{ padding: '8px 12px 10px', borderTop: '1px solid #f1f5f9', display: 'flex', gap: 6, alignItems: 'flex-end', flexShrink: 0 }}>
                  <button onClick={() => fileRef.current?.click()} style={{ background: 'none', border: 'none', color: '#94a3b8', cursor: 'pointer', padding: 6, borderRadius: 8, display: 'flex', flexShrink: 0 }}>
                    <Paperclip size={16} />
                  </button>
                  <textarea
                    value={texto} onChange={e => setTexto(e.target.value)} onPaste={handlePaste}
                    onKeyDown={e => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); enviarMensagem(); } }}
                    placeholder="Digite... (Enter envia · Ctrl+V para print)"
                    rows={2}
                    style={{ flex: 1, padding: '7px 10px', border: '1px solid #e2e8f0', borderRadius: 10, fontSize: 13, resize: 'none', outline: 'none', fontFamily: 'inherit', lineHeight: 1.4 }}
                  />
                  <button onClick={enviarMensagem} disabled={(!texto.trim() && !anexos.length) || enviando}
                    style={{ background: '#0D63DB', color: 'white', border: 'none', borderRadius: 10, padding: '9px 10px', cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center', opacity: ((!texto.trim() && !anexos.length) || enviando) ? 0.5 : 1, flexShrink: 0 }}>
                    {enviando ? <Loader2 size={14} style={{ animation: 'spin 1s linear infinite' }} /> : <Send size={14} />}
                  </button>
                  <input ref={fileRef} type="file" accept={ACEITA_DOCUMENTO} style={{ display: 'none' }} onChange={handleFile} />
                </div>
              )}
            </>
          )}

          <style>{`
            @keyframes spin { to { transform: rotate(360deg); } }
            @keyframes bounce { 0%,60%,100% { transform: translateY(0); } 30% { transform: translateY(-4px); } }
          `}</style>
        </div>
      )}
    </>
  );
}
