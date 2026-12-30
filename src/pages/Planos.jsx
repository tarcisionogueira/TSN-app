import React, { useState, useEffect, useRef } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { Check, ChevronDown, ChevronUp, ArrowRight, Share2, MessageCircle, Search, GraduationCap, Users } from 'lucide-react';
import { parcelamento, POLITICA_PARCELAMENTO } from '../utils/parcelamento';
import { useJurosCartao } from '../utils/jurosCartao';
import { supabase } from '../utils/supabase';
import { PLANOS as PLANOS_STATIC } from '../data/cursos';
import { acessoAssessoria } from '../lib/assessoria-acesso';
import { useAuth } from '../contexts/AuthContext';
import { fetchPlanosComConfig } from '../utils/planosConfig';
import { usePlanos } from '../contexts/PlanosContext';
import { salvarRef } from '../utils/ref';
import { registrarEvento } from '../utils/tracker';
import BotaoWhatsappLp from '../components/BotaoWhatsappLp';
import { EXEMPLO, contaExemplo } from '../lib/relatorio-exemplo';

// Curso "Pronto para Arrematar em 7 dias" (mesmo link de AgendarAvaliacao.jsx). Sem preço aqui: quem mostra é a página dele.
const LINK_CURSO = '/p/curso/76a935f1-6a1c-4d87-bc20-33b1699db330';

// O que o Fred faz para o ASSINANTE (29/12, dono). Cada linha confere com o código: textoNivelAtendimento (dúvidas, conta do
// arremate, busca) em api/whatsapp-responder.js e api/_relatorio-wa.js (o relatório volta como resumo + link, usando a cota do plano).
const FRED_FAZ = [
  'Tira suas dúvidas sobre edital, matrícula e riscos',
  'Orienta o próximo passo e monta a conta do arremate',
  'Aprimora o seu dossiê: objetivo, cidades e orçamento',
  'Procura imóveis no seu perfil quando você pedir',
  'Gera o relatório do imóvel e envia o resumo com o link na conversa',
];
// Os 7 temas são os títulos dos módulos publicados na página do curso.
const CURSO_DIAS = [
  'A base: como o lucro nasce antes do lance', 'Onde estão as oportunidades', 'Quanto o imóvel vale de verdade',
  'Quanto custa deixar o imóvel pronto', 'O que o edital e a matrícula escondem', 'Até quanto você pode pagar', 'O dia do leilão',
];

// 29/12 (arena da tela de planos): só as dúvidas que travam a compra. Dúvida TÉCNICA de leilão (financiar, ocupado) é
// respondida em uma frase e leva ao plano: quem não assina não recebe orientação (regra do dono, a mesma do WhatsApp).
const buildFAQS = ({ precoMesLabel, mesAnualLabel, anoLabel, logado }) => [
  { q: 'Nunca arrematei. Consigo usar?', r: 'Sim. Você escolhe o imóvel ou o veículo e o relatório mostra, em linguagem simples, quanto vale, quais os riscos e até quanto dar de lance. Se preferir aprender antes, temos o curso. Se quiser companhia na compra, temos a Assessoria.' },
  { q: 'O plano grátis gera relatório?', r: 'Não. O Explorador busca os leilões, salva imóveis e recebe avisos de oportunidades por e-mail. Os relatórios fazem parte do Investidor Pro. Antes de assinar, abra o relatório de exemplo nesta página e veja o que você recebe.' },
  { q: 'Posso financiar o imóvel?', r: 'Depende do edital de cada lote. No Investidor Pro você abre o edital do imóvel que escolheu e simula as parcelas. Na Assessoria, a nossa equipe confere isso com você.' },
  { q: 'E se o imóvel estiver ocupado?', r: 'Isso muda a conta e o prazo, e precisa ser visto antes do lance. No Investidor Pro, o relatório aponta o que os documentos dizem sobre a ocupação. Na Assessoria, a equipe acompanha até a posse.' },
  { q: 'Como contrato a assessoria?', r: `A contratação é por arrematação, dentro da plataforma${logado ? '' : ': crie sua conta grátis para ver valores e condições'}. Cada contrato cobre uma arrematação, com até 12 meses para realizá-la. Enquanto a assessoria estiver ativa, você tem tudo do Investidor Pro, sem mensalidade.` },
  // Com valores LIDOS do planos_config (25/10): sem eles, a resposta sai sem número em vez de inventar um.
  { q: 'Como cancelo, e qual a diferença entre mensal e anual?', r: `No mensal não há fidelidade: cancele quando quiser, sem multa. No anual${precoMesLabel && mesAnualLabel && anoLabel ? ` você paga ${anoLabel} uma vez, o que equivale a ${mesAnualLabel}/mês em vez de ${precoMesLabel}/mês, e` : ''} pode cancelar a renovação a qualquer momento: não há nova cobrança nem estorno do período já contratado, e o acesso vai até o fim dos 12 meses.` },
  { q: 'Como posso pagar?', r: 'Com cartão de crédito, débito ou PIX. Há parcelamento em até 12× no cartão; a partir da 4ª parcela, os juros são assumidos pelo cliente conforme a operadora.' },
];

export default function Planos() {
  const nav = useNavigate();
  const { juros: jurosMp } = useJurosCartao(); // juros reais do 12× (gateway_taxas), 07/11
  const { user, role, effectiveUserId } = useAuth();
  // 02/09 — POR QUE O PREÇO NÃO CHEGAVA AQUI DEPOIS DE MUDAR NO /admin.
  // Esta tela buscava o planos_config UMA vez, no mount (deps []). Quem deixa a página
  // aberta numa aba, muda o preço no admin em outra e volta, não remonta nada: a tela
  // segue exibindo o valor que leu na primeira vez, sem erro e sem sinal — só um F5
  // resolvia. O PlanosContext já sabe disso: ele re-busca a cada navegação de rota e
  // quando a aba volta a ficar visível, e o admin invalida o cache dele ao salvar.
  // O fetch local fica como REDE (primeiro paint e rota aberta direto), e o contexto
  // manda quando chega.
  const planosCtx = usePlanos();
  const [PLANOS, setPLANOS] = useState(PLANOS_STATIC);
  useEffect(() => { if (planosCtx) setPLANOS(planosCtx); }, [planosCtx]);
  const [faqAberto, setFaqAberto] = useState(0); // a primeira dúvida já abre
  const [periodo, setPeriodo] = useState('mensal');
  const [dv, setDv] = useState({ open: false, nome: '', email: user?.email || '', tel: '', msg: '', enviando: false, ok: false, erro: '' });
  const [searchParams] = useSearchParams();
  const [souParceiro, setSouParceiro] = useState(false);   // parceiro_aceite_em preenchido
  const [meuCodigo, setMeuCodigo] = useState('');           // codigo_indicacao curto p/ o link de venda
  const [copiadoKey, setCopiadoKey] = useState(null);       // feedback do "Compartilhar" por plano
  const [tabelaAberta, setTabelaAberta] = useState(false);  // "ver tudo o que inclui" abre a comparação
  const [caminho, setCaminho] = useState('');               // pro | aprender | equipe: vai na mensagem do WhatsApp
  const botaoProRef = useRef(null);
  // Página de venda: o banner "Instalar app" (PwaInstall) só aparece depois que a pessoa rola.
  useEffect(() => {
    window.__tsnLanding = true; window.dispatchEvent(new Event('tsn:landing'));
    return () => { window.__tsnLanding = false; window.dispatchEvent(new Event('tsn:landing')); };
  }, []);

  // Mede "botão VISTO" uma vez por visita: sem isso, zero clique não diz se a pessoa recusou ou nem chegou nele.
  useEffect(() => {
    const el = botaoProRef.current;
    if (!el || typeof IntersectionObserver === 'undefined') return;
    const obs = new IntersectionObserver((es) => {
      if (es.some((e) => e.isIntersecting)) { registrarEvento('lp_secao', { alvo: 'planos_botao_pro' }); obs.disconnect(); }
    }, { threshold: 0.6 });
    obs.observe(el);
    return () => obs.disconnect();
  }, []);

  const rolarAte = (id) => document.getElementById(id)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  const escolherCaminho = (c) => {
    setCaminho(c);
    registrarEvento('lp_cta', { alvo: `planos_caminho_${c}${user ? '' : '_anon'}` });
    rolarAte({ pro: 'plano-top2', aprender: 'plano-curso', equipe: 'plano-assessorado' }[c]);
  };
  const alternarTabela = () => {
    const abrir = !tabelaAberta;
    setTabelaAberta(abrir);
    if (abrir) setTimeout(() => rolarAte('comparar-planos'), 60);
  };

  const enviarDuvida = async () => {
    setDv(d => ({ ...d, enviando: true, erro: '' }));
    try {
      const r = await fetch('/api/duvida', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ nome: dv.nome, email: dv.email, telefone: dv.tel, mensagem: dv.msg, origem: 'duvida_planos' }),
      });
      const d = await r.json().catch(() => ({}));  // 500 com corpo HTML não vira "Unexpected token <"
      if (!r.ok) throw new Error(d.error || 'Erro ao enviar');
      setDv(s => ({ ...s, enviando: false, ok: true }));
    } catch (e) {
      setDv(s => ({ ...s, enviando: false, erro: e.message }));
    }
  };

  useEffect(() => { fetchPlanosComConfig().then(setPLANOS); }, []);

  // Captura a INDICAÇÃO do link de venda do parceiro (?ref=CODE) e a persiste — antes
  // Planos NÃO capturava, então o ref se perdia ao ir p/ o checkout/cadastro e o parceiro
  // não recebia o crédito. O cadastro (AuthContext) consome tsn_ref_codigo no signup.
  useEffect(() => {
    const ref = searchParams.get('ref');
    if (ref) salvarRef(ref); // persiste com janela de 30 dias
  }, [searchParams]);

  // Deep-link do plano que o parceiro compartilhou (?plano=KEY): rola até o card.
  useEffect(() => {
    const alvo = searchParams.get('plano');
    if (!alvo) return;
    const t = setTimeout(() => {
      const el = document.getElementById(`plano-${alvo.replace('_anual', '')}`);
      if (el) {
        el.scrollIntoView({ block: 'start' }); // salto direto: a animação se perdia em aparelho lento e o link parava no topo
        el.style.transition = 'box-shadow .3s'; el.style.boxShadow = '0 0 0 3px #0D63DB';
        setTimeout(() => { el.style.boxShadow = ''; }, 2200);
      }
    }, 500);
    return () => clearTimeout(t);
  }, [searchParams, PLANOS]);

  // Só parceiros (parceiro_aceite_em) veem o botão "Compartilhar"; carrega o código curto
  // do link de venda (gera se ainda não existir, como faz a tela Minha Rede).
  useEffect(() => {
    if (!user?.id) { setSouParceiro(false); return; }
    let vivo = true;
    (async () => {
      try {
        // Suporte: código de indicação do usuário VISTO; não gera código como admin.
        const alvoId = effectiveUserId || user.id;
        const suporte = alvoId !== user.id;
        const { data: p } = await supabase.from('perfis').select('parceiro_aceite_em, codigo_indicacao').eq('id', alvoId).maybeSingle();
        if (!vivo) return;
        setSouParceiro(!!p?.parceiro_aceite_em);
        let cod = p?.codigo_indicacao;
        if (!cod && p?.parceiro_aceite_em && !suporte) {
          try { await supabase.rpc('gerar_codigo_indicacao', { p_id: user.id }); const { data: p2 } = await supabase.from('perfis').select('codigo_indicacao').eq('id', user.id).maybeSingle(); cod = p2?.codigo_indicacao; } catch { /* fallback no uid */ }
        }
        if (vivo && cod) setMeuCodigo(cod);
      } catch { /* mantém não-parceiro */ }
    })();
    return () => { vivo = false; };
  }, [user?.id, effectiveUserId]);

  // Compartilha o link de venda do plano (leva a indicação do parceiro).
  // Aponta para a TELA ESPECÍFICA do plano (/checkout?plano=KEY) — igual aos ebooks/cursos,
  // que abrem a página do produto. Antes abria a LISTA de planos (/planos?plano=KEY), que só
  // rolava até o card; o cliente caía na tela genérica, não na do produto comercializado.
  // O /checkout é público: apresenta o plano e faz o cadastro/pagamento inline para quem
  // ainda não tem conta (visitante que recebeu o link do parceiro), preservando o ?ref=.
  const compartilharPlano = (key) => {
    const cod = meuCodigo || user?.id || '';
    const url = `${window.location.origin}/#/checkout?plano=${key}${cod ? `&ref=${cod}` : ''}`;
    // COPIA o link DIRETO (pedido do dono: sem abrir a folha de compartilhamento do sistema).
    (async () => {
      try {
        if (navigator.clipboard?.writeText) await navigator.clipboard.writeText(url);
        else { const ta = document.createElement('textarea'); ta.value = url; ta.style.position = 'fixed'; ta.style.opacity = '0'; document.body.appendChild(ta); ta.select(); document.execCommand('copy'); document.body.removeChild(ta); }
      } catch { window.prompt('Copie o link:', url); }
    })();
    setCopiadoKey(key); setTimeout(() => setCopiadoKey(k => (k === key ? null : k)), 2000);
  };

  // Formata um valor; usado para totais/economias derivados do planos_config.
  const fmtR = (v) => 'R$ ' + Number(v || 0).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const ativoPlano = (key) => PLANOS[key]?.ativo !== false; // mostra durante o load (undefined)

  // Valores reais do Investidor Pro (planos_config) para o FAQ
  // 25/10 (arena pré-login): os fallbacks `|| 49.90` e `|| 899` eram valores VELHOS — se o planos_config não
  // carregasse, o FAQ prometia R$ 49,90 e o checkout cobrava R$ 89,90. Valor não lido = nenhum preço.
  const _precoMes = PLANOS.top2?.doBanco && Number(PLANOS.top2?.preco) > 0 ? Number(PLANOS.top2.preco) : null;
  const _precoAno = PLANOS.top2?.doBanco && Number(PLANOS.top2?.precoAnual) > 0 ? Number(PLANOS.top2.precoAnual) : null;
  const FAQS = buildFAQS({
    precoMesLabel: _precoMes ? fmtR(_precoMes) : null,
    mesAnualLabel: _precoAno ? fmtR(_precoAno / 12) : null,
    anoLabel: _precoAno ? fmtR(_precoAno) : null,
    logado: !!user,
  });

  // 25/10 (arena pré-login, passo 1) — O CLIQUE DE COMPRA ABRIA A TELA ERRADA. O visitante sem conta ia para
  // `/login?next=/checkout?plano=X`, sem modo=cadastro e sem plano=: caía em "Entrar · Acesse sua conta", com
  // campo de senha e sem o aviso do plano escolhido. E o next levava só `plano=key` — o `ciclo=anual` ficava
  // em `params` e se perdia: quem escolheu R$ 74,92/mês no anual chegava ao checkout no mensal de R$ 89,90.
  // Agora o visitante vai ao CADASTRO com o plano e o next leva os MESMOS params do logado (ciclo incluso).
  // O lp_cta sai ANTES de navegar (a fila do tracker sobrevive à troca de rota — é SPA).
  const urlCompra = (params) => {
    const plano = params.get('plano');
    return user ? `/checkout?${params}`
      : `/login?modo=cadastro&plano=${encodeURIComponent(plano)}&next=${encodeURIComponent(`/checkout?${params}`)}`;
  };
  const ir = (key, posicao) => {
    const plano = PLANOS[key];
    if (!plano) return;
    registrarEvento('lp_cta', { alvo: `planos_${key}_${periodo}${user ? '' : '_anon'}`, ...(posicao ? { detalhe: posicao } : {}) });
    if (plano.preco === 0) { nav(user ? '/membros' : '/login?modo=cadastro&plano=explorador'); return; }
    const params = new URLSearchParams({ plano: key });
    if (periodo === 'anual' && Number(plano.precoAnual) > 0) params.set('ciclo', 'anual'); // abre o checkout no anual
    nav(urlCompra(params));
  };

  const irAnual = (key) => {
    const aKey = `${key}_anual`;
    registrarEvento('lp_cta', { alvo: `planos_${aKey}${user ? '' : '_anon'}` });
    nav(urlCompra(new URLSearchParams({ plano: aKey })));
  };

  const atual = (key) => user && (key === role || `${key}_anual` === role);

  // Posição do plano na escada (p/ rotular a CTA como atual/upgrade/downgrade quando logado).
  const RANK = { explorador: 0, top2: 1, top2_anual: 1, assessorado: 2, assessorado_anual: 2, clube: 3, clube_anual: 3 };
  const meuRank = user ? (RANK[role] ?? -1) : -1; // -1 = visitante ou papel sem plano de cliente (equipe)
  // Retorna 'atual' | 'downgrade' | 'contratar' para o card `key`.
  const ctaTipo = (key) => {
    if (atual(key)) return 'atual';
    if (meuRank >= 0 && RANK[key] < meuRank) return 'downgrade';
    return 'contratar';
  };
  // Downgrade/cancelamento é gerido em Meu Perfil › Assinatura (não refaz cobrança aqui).
  const irDowngrade = () => nav('/perfil?aba=assinatura');

  const CheckItem = ({ txt, light, off }) => (
    <div style={{ display: 'flex', alignItems: 'flex-start', gap: 10, opacity: off ? 0.65 : 1 }}>
      <div style={{ width: 18, height: 18, borderRadius: '50%', background: off ? '#f1f5f9' : light ? 'rgba(134,239,172,0.2)' : '#dcfce7', display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0, marginTop: 2 }}>
        {off ? <span style={{ fontSize: 11, color: '#64748b', fontWeight: 800, lineHeight: 1 }}>×</span> : <Check size={10} color={light ? '#86efac' : '#16a34a'} strokeWidth={3} />}
      </div>
      <span style={{ fontSize: 15.5, color: off ? '#64748b' : light ? '#f0f9ff' : '#334155', lineHeight: 1.5 }}>{txt}</span>
    </div>
  );

  // Cabeçalho dos 3 cards lado a lado (21/10, dono: "alinhamento, fontes"): MESMA altura e MESMO tamanho de
  // preço, sem quebrar linha — o card mais estreito partia "R$ 29,90" em duas e as listas começavam desalinhadas.
  const mesesGratis = (k) => { const p = PLANOS[k]; return p?.preco > 0 && p?.precoAnual > 0 ? Math.round(12 - p.precoAnual / p.preco) : 0; };
  const PRECO_TOPO = { fontSize: 'clamp(34px, 3.4vw, 46px)', fontWeight: 900, lineHeight: 1.05, whiteSpace: 'nowrap', letterSpacing: '-0.5px' };

  // Botão de compra do Investidor Pro: junto do preço e repetido no fim do cartão (29/12). No celular ele só aparecia
  // em 1.248 px, e 81 pessoas passaram pela tela sem um clique.
  const botaoPro = (posicao) => (
    <button onClick={() => ctaTipo('top2') === 'downgrade' ? irDowngrade() : ir('top2', posicao)} disabled={atual('top2')}
      style={{ width: '100%', padding: '15px', border: 'none', borderRadius: 12, background: atual('top2') ? 'rgba(255,255,255,0.15)' : 'white', color: atual('top2') ? '#dbeafe' : '#084BA6', fontWeight: 800, fontSize: 16.5, cursor: atual('top2') ? 'default' : 'pointer', boxShadow: atual('top2') ? 'none' : '0 4px 16px rgba(0,0,0,0.2)', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 8 }}>
      {atual('top2') ? 'Seu plano atual' : ctaTipo('top2') === 'downgrade' ? 'Fazer downgrade' : <><span>Assinar Investidor Pro</span> <ArrowRight size={17} /></>}
    </button>
  );
  const ex = contaExemplo();
  const brl0 = (v) => Number(v).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL', maximumFractionDigits: 0 });
  const abrirExemplo = (onde) => { registrarEvento('lp_cta', { alvo: 'planos_exemplo', detalhe: onde }); nav('/exemplo'); };

  // Preço comercial: a PARCELA em DESTAQUE (visão de acessibilidade — mais
  // comercial) e o valor à vista com o % OFF em texto secundário. `mensal` mostra
  // a parcela como /mês (Leilão Club); senão como 12× (Assessoria, sem juros desde 07/11).
  const PrecoComercial = ({ planoKey, dark, mensal }) => {
    const p = PLANOS[planoKey] || {};
    // 29/12: sem a leitura do banco, nenhum preço (a reserva do código dizia R$ 4.800 à vista; o valor é R$ 5.000).
    if (!p.doBanco) return <div style={{ fontSize: 15, color: dark ? '#c7d2fe' : '#475569', marginBottom: 18 }}>Veja o valor na próxima etapa.</div>;
    const vistaLabel = p.precoVistaLabel || p.precoLabel || '';
    const desc = Number(p.desconto_vista_pct) || 0;
    const cheio = Number(p.preco) || 0;
    const cheioLabel = p.precoLabel || '';
    const vistaNum = p.precoVista || cheio;
    const economia = desc > 0 && cheio && vistaNum ? cheio - vistaNum : 0;
    const corPrim = dark ? 'white' : '#111';
    const corSec = dark ? '#c7d2fe' : '#475569';
    const corDis = dark ? 'rgba(165,180,252,0.85)' : '#64748b';
    const badgeBg = dark ? 'rgba(134,239,172,0.16)' : '#dcfce7';
    const badgeFg = dark ? '#86efac' : '#15803d';
    // 07/11 (dono): assessoria em até 12× SEM juros (o BidPro absorve); o resto segue a política de cada produto.
    const semJuros = /^assessorado/.test(planoKey) ? POLITICA_PARCELAMENTO.assessoria_parcelada.sem_juros_ate : 1;
    const p12 = parcelamento(cheio, 12, semJuros, jurosMp);
    const parcela = fmtR(mensal ? cheio / 12 : p12.parcela); // mensal = mensalidade recorrente, sem juros
    const destaque = mensal ? parcela : `12× ${parcela}`;
    const linhaMeio = mensal
      ? `total ${cheioLabel} em 12× no cartão ou PIX`
      : p12.comJuros ? `total ${fmtR(p12.total)} em 12× (juros do cartão) · ${cheioLabel} em 1×` : `total ${fmtR(p12.total)} em até 12× sem juros no cartão`;
    const linhaVista = `ou ${vistaLabel} à vista no PIX ou cartão 1×${economia ? ` · economize ${fmtR(economia)}` : ''}`;
    return (
      <div style={{ marginBottom: 18 }}>
        <div style={{ display: 'flex', alignItems: 'baseline', gap: 8, flexWrap: 'wrap' }}>
          <div style={{ fontSize: 42, fontWeight: 900, color: corPrim, lineHeight: 1.05 }}>{destaque}</div>
          {mensal && <div style={{ fontSize: 16, fontWeight: 800, color: corSec }}>/mês</div>}
          {desc > 0 && <span style={{ background: badgeBg, color: badgeFg, fontSize: 12, fontWeight: 800, padding: '3px 10px', borderRadius: 20 }}>{desc.toLocaleString('pt-BR', { maximumFractionDigits: 0 })}% OFF à vista</span>}
        </div>
        <div style={{ fontSize: 13, color: corSec, marginTop: 5, fontWeight: 600 }}>{linhaMeio}</div>
        <div style={{ fontSize: 12, color: corDis, marginTop: 7 }}>{linhaVista}</div>
      </div>
    );
  };

  // Botão "Compartilhar este plano" — só aparece para PARCEIROS. Gera o link de venda
  // do plano com a indicação embutida (?ref=...&plano=...).
  const BotaoCompartilhar = ({ planoKey, dark }) => {
    if (!souParceiro) return null;
    const copiado = copiadoKey === planoKey;
    return (
      <button onClick={() => compartilharPlano(planoKey)}
        style={{ width: '100%', marginTop: 10, padding: '10px', border: dark ? '1px solid rgba(255,255,255,0.35)' : '1px solid #cbd5e1', borderRadius: 10, background: 'transparent', color: dark ? '#e0f2fe' : '#334155', fontWeight: 700, fontSize: 13, cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 8 }}>
        {copiado ? <><Check size={14} /> Link copiado</> : <><Share2 size={14} /> Compartilhar / Vender</>}
      </button>
    );
  };

  return (
    <div style={{ background: '#f8fafc', minHeight: '100vh' }}>

      {/* ── Hero ── */}
      {/* 29/12 (arena): o topo diz o que o BidPro faz e abre os três caminhos que o atendimento usa no WhatsApp. Nenhum
          caminho esconde plano. O Mensal/Anual desceu para o cartão do Investidor Pro, o único plano que tem ciclo. */}
      <div className="planos-topo" style={{ background: 'linear-gradient(135deg, #080f1a 0%, #0d2a50 100%)', padding: '44px 20px 36px', textAlign: 'center', position: 'relative', overflow: 'hidden' }}>
        <div style={{ position: 'absolute', inset: 0, backgroundImage: 'radial-gradient(ellipse at 20% 80%, rgba(13,99,219,0.2) 0%, transparent 50%), radial-gradient(ellipse at 80% 20%, rgba(99,102,241,0.12) 0%, transparent 50%)' }} />
        <div style={{ position: 'relative' }}>
          <h1 style={{ fontSize: 'clamp(25px,4.2vw,42px)', fontWeight: 900, color: 'white', margin: '0 0 10px', lineHeight: 1.12, letterSpacing: '-0.8px' }}>
            Antes do lance, saiba se o leilão <span style={{ color: '#60a5fa' }}>vale a pena.</span>
          </h1>
          <p style={{ color: '#cbd5e1', fontSize: 16, maxWidth: 620, margin: '0 auto 18px', lineHeight: 1.5 }}>
            O BidPro encontra o imóvel ou veículo em leilão, confere os riscos e, se você quiser, a nossa equipe acompanha a compra até a posse.
          </p>
          <div role="group" aria-label="Como você quer começar" style={{ display: 'grid', gridTemplateColumns: 'repeat(3, minmax(0, 1fr))', gap: 8, maxWidth: 620, margin: '0 auto' }}>
            {[['pro', 'Analisar sozinho', Search], ['aprender', 'Aprender primeiro', GraduationCap], ['equipe', 'Ter a equipe comigo', Users]].map(([k, rot, Icone]) => (
              <button key={k} onClick={() => escolherCaminho(k)} aria-pressed={caminho === k}
                style={{ minHeight: 48, padding: '8px 6px', borderRadius: 12, border: '1px solid rgba(147,197,253,0.45)', cursor: 'pointer', fontWeight: 700, fontSize: 14.5, lineHeight: 1.25, background: caminho === k ? 'white' : 'rgba(255,255,255,0.08)', color: caminho === k ? '#084BA6' : 'white' }}>
                <Icone size={19} aria-hidden="true" style={{ display: 'block', margin: '0 auto 4px', color: caminho === k ? '#0D63DB' : '#93c5fd' }} />
                {rot}
              </button>
            ))}
          </div>
        </div>
      </div>

      <div className="planos-corpo" style={{ maxWidth: 1100, margin: '0 auto', padding: '32px 20px 64px' }}>

        {/* Gatilho de preço (passo 8): contagem regressiva quando há aumento AGENDADO do
            Investidor Pro. Converte antes da virada ("assine agora e trave o preço"). */}
        {(() => {
          const p = PLANOS.top2;
          const venc = p?.precoVigencia ? new Date(p.precoVigencia) : null;
          if (!p?.precoAgendado || !venc || isNaN(venc.getTime()) || venc <= new Date()) return null;
          const dataFmt = venc.toLocaleDateString('pt-BR', { day: '2-digit', month: 'long', year: 'numeric' });
          return (
            <div style={{ maxWidth: 920, margin: '0 auto 20px', background: 'linear-gradient(135deg,#fef3c7,#fde68a)', border: '1px solid #f59e0b', borderRadius: 14, padding: '14px 18px', display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
              <span style={{ fontSize: 22 }}>⏳</span>
              <div style={{ flex: 1, minWidth: 220 }}>
                <div style={{ fontSize: 14.5, fontWeight: 800, color: '#92400e' }}>
                  O Investidor Pro passa de {fmtR(p.preco)} para {p.precoAgendadoLabel}/mês em {dataFmt}.
                </div>
                <div style={{ fontSize: 12.5, color: '#b45309', marginTop: 2 }}>
                  Assine agora e <strong>trave {fmtR(p.preco)}/mês</strong> enquanto sua assinatura ficar ativa. No plano anual, você garante o preço por 12 meses.
                </div>
              </div>
            </div>
          );
        })()}


        {/* ── Investidor Pro em destaque e Explorador em faixa (29/12, 2ª volta, dono): lado a lado, o Explorador ficava com meio
            cartão vazio no computador e o Pro não tinha espaço para dizer o que entrega, a começar pelo Fred. ── */}
        <div id="plano-top2" style={{ background: 'linear-gradient(145deg, #084BA6 0%, #0a357d 100%)', borderRadius: 24, border: '2px solid #3b82f6', padding: '32px', maxWidth: 980, boxSizing: 'border-box', margin: '0 auto 20px', boxShadow: '0 12px 40px rgba(37,99,235,0.3)', scrollMarginTop: 90 }} className="card-pro">
          <div className="pro-grade" style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1fr) minmax(0, 1.1fr)', gap: 36 }}>
            <div>
            <div style={{ display: 'inline-block', background: 'rgba(255,255,255,0.2)', color: '#ffffff', fontSize: 12.5, fontWeight: 800, textTransform: 'uppercase', letterSpacing: 1.2, padding: '5px 12px', borderRadius: 8, marginBottom: 12 }}>Investidor Pro</div>
            <p style={{ fontSize: 'clamp(16px, 1.7vw, 20px)', color: 'white', margin: '0 0 10px', lineHeight: 1.4, fontWeight: 700 }}>
              Saiba quanto vale, quais os riscos e até quanto dar de lance.
            </p>
            {/* Preço SÓ do planos_config: não carregou, não aparece número nenhum (havia um "R$ 37,49" velho de reserva). */}
            {(periodo === 'anual' ? _precoAno : _precoMes) && (
              <div style={{ display: 'flex', alignItems: 'baseline', gap: 8, marginBottom: 14 }}>
                <div style={{ ...PRECO_TOPO, color: 'white' }}>{fmtR(periodo === 'anual' ? _precoAno / 12 : _precoMes)}</div>
                <div style={{ fontSize: 16, color: '#dbeafe' }}>/mês</div>
              </div>
            )}
            <div ref={botaoProRef}>{botaoPro('topo')}</div>
            <div style={{ fontSize: 14, color: '#dbeafe', margin: '10px 0 0', lineHeight: 1.5 }}>
              {periodo === 'anual' && _precoAno
                ? `${fmtR(_precoAno)}/ano, equivale a ${fmtR(_precoAno / 12)}/mês. Renova em 12 meses; cancele a renovação antes.`
                : 'Sem fidelidade. Cancele quando quiser.'}
            </div>
            <button onClick={() => abrirExemplo('cartao')}
              style={{ alignSelf: 'flex-start', background: 'none', border: 'none', padding: '8px 0', margin: '4px 0 8px', color: 'white', fontWeight: 800, fontSize: 15.5, textDecoration: 'underline', textUnderlineOffset: 3, cursor: 'pointer' }}>
              Ver um relatório de exemplo
            </button>
            {_precoAno && (
              <div role="group" aria-label="Ciclo de cobrança" style={{ display: 'flex', gap: 4, padding: 4, background: 'rgba(0,0,0,0.18)', border: '1px solid rgba(255,255,255,0.2)', borderRadius: 12 }}>
                {[['mensal', 'Mensal'], ['anual', `Anual${mesesGratis('top2') > 0 ? ` · ${mesesGratis('top2')} meses grátis` : ''}`]].map(([k, rot]) => (
                  <button key={k} onClick={() => setPeriodo(k)} aria-pressed={periodo === k}
                    style={{ flex: k === 'anual' ? 2.3 : 1, minHeight: 44, padding: '8px 4px', whiteSpace: 'nowrap', borderRadius: 9, border: 'none', cursor: 'pointer', fontWeight: 800, fontSize: 14, background: periodo === k ? 'white' : 'transparent', color: periodo === k ? '#084BA6' : 'white' }}>
                    {rot}
                  </button>
                ))}
              </div>
            )}
            </div>
            <div>
              <h3 style={{ fontSize: 13, fontWeight: 800, textTransform: 'uppercase', letterSpacing: 1, color: '#93c5fd', margin: '0 0 12px' }}>Relatórios e dados</h3>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 10, marginBottom: 22 }}>
                {[
                  'Quanto o imóvel vale e até quanto dar de lance',
                  'Riscos apontados no edital e na matrícula',
                  'Quem é o leiloeiro, o link do lote e os documentos',
                  'Relatórios de mercado e documental de até 10 imóveis por mês',
                  'Até 10 relatórios de veículos por mês, com FIPE',
                ].map(t => <CheckItem key={t} txt={t} light />)}
              </div>
              <h3 style={{ fontSize: 13, fontWeight: 800, textTransform: 'uppercase', letterSpacing: 1, color: '#93c5fd', margin: '0 0 12px' }}>Também incluído</h3>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                {['Simulação de parcelas e rentabilidade do aluguel', 'Revista BidPro todo mês e todos os eBooks'].map(t => <CheckItem key={t} txt={t} light />)}
              </div>
            </div>
          </div>

          <div className="fred-painel" style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1.1fr) minmax(0, 1fr)', gap: 28, alignItems: 'center', background: 'white', borderRadius: 18, padding: '24px 26px', margin: '26px 0 20px' }}>
            <div>
              <div style={{ display: 'flex', alignItems: 'center', gap: 12, marginBottom: 14 }}>
                <span aria-hidden="true" style={{ flexShrink: 0, width: 44, height: 44, borderRadius: '50%', background: '#15803d', color: 'white', display: 'flex', alignItems: 'center', justifyContent: 'center' }}><MessageCircle size={23} /></span>
                <div>
                  <h3 style={{ fontSize: 20, fontWeight: 900, color: '#0f172a', margin: 0, lineHeight: 1.2 }}>Fred no seu WhatsApp</h3>
                  <div style={{ fontSize: 14.5, color: '#475569', marginTop: 2 }}>Seu assessor de leilão com inteligência artificial</div>
                </div>
              </div>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                {FRED_FAZ.map(t => <CheckItem key={t} txt={t} />)}
              </div>
            </div>
            <div style={{ background: '#efeae2', borderRadius: 14, padding: 14 }}>
              <div style={{ fontSize: 13, color: '#57534e', textAlign: 'center', marginBottom: 10 }}>Exemplo de conversa</div>
              {[
                [true, 'Fred, quero o relatório deste apartamento.'],
                [false, 'Pedido recebido! Leva uns 15 minutos; mando o resultado aqui.'],
                [false, `Ficou pronto. Valor de mercado estimado: ${brl0(ex.valorMercado)}. O relatório completo está neste link.`],
              ].map(([dela, t], i) => (
                <div key={t} className={i === 1 ? 'so-desktop' : undefined} style={{ width: 'fit-content', maxWidth: '88%', marginLeft: dela ? 'auto' : 0, marginBottom: 8, background: dela ? '#d9fdd3' : 'white', color: '#1f2937', borderRadius: 10, padding: '9px 12px', fontSize: 15, lineHeight: 1.45, boxSizing: 'border-box' }}>{t}</div>
              ))}
            </div>
          </div>

          <div className="pro-fim" style={{ display: 'flex', alignItems: 'center', gap: 20 }}>
            {!atual('top2') && <div style={{ flex: '0 0 320px' }}>{botaoPro('fim')}</div>}
            <button onClick={alternarTabela} aria-expanded={tabelaAberta} aria-controls="comparar-planos" style={{ background: 'none', border: 'none', color: 'white', fontWeight: 800, fontSize: 15.5, cursor: 'pointer', padding: '10px 0', display: 'flex', alignItems: 'center', gap: 4 }}>
              {tabelaAberta ? <>Fechar a comparação <ChevronUp size={16} /></> : <>Comparar com o plano grátis <ChevronDown size={16} /></>}
            </button>
          </div>
          <p style={{ fontSize: 13, color: '#dbeafe', margin: '12px 0 0', lineHeight: 1.5 }}>
            Relatórios feitos por IA a partir dos documentos disponíveis. Não garantem resultado nem substituem advogado. Os pedidos pelo WhatsApp usam os relatórios do plano.
          </p>
          <BotaoCompartilhar planoKey="top2" dark />
        </div>

        <div id="plano-explorador" className="faixa-explorador" style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1fr) minmax(0, 1.5fr) 220px', gap: 24, alignItems: 'center', background: 'white', borderRadius: 20, border: atual('explorador') ? '2px solid #0D63DB' : '1px solid #cbd5e1', padding: '24px 32px', maxWidth: 980, boxSizing: 'border-box', margin: '0 auto 28px', scrollMarginTop: 90 }}>
          <div>
            <div style={{ display: 'inline-block', background: '#eef2ff', color: '#1e293b', fontSize: 12.5, fontWeight: 800, textTransform: 'uppercase', letterSpacing: 1.2, padding: '5px 12px', borderRadius: 8, marginBottom: 8 }}>Explorador</div>
            <div style={{ fontSize: 30, fontWeight: 900, color: '#111', lineHeight: 1.1 }}>Grátis</div>
            <div style={{ fontSize: 14.5, color: '#475569', marginTop: 4 }}>Para conhecer os leilões. Sem cartão de crédito.</div>
          </div>
          <div className="exp-itens" style={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: '10px 16px' }}>
            {['Busca de imóveis e veículos', 'Avisos por e-mail', 'Calculadora de Arrematação', 'Cursos e materiais gratuitos'].map(t => <CheckItem key={t} txt={t} />)}
          </div>
          <div>
            <button onClick={() => ctaTipo('explorador') === 'downgrade' ? irDowngrade()
              : user ? nav('/checkout?plano=explorador')
              : (registrarEvento('lp_cta', { alvo: 'planos_explorador_anon' }), nav('/login?modo=cadastro&plano=explorador'))} disabled={atual('explorador')}
              style={{ width: '100%', padding: '14px 18px', border: 'none', borderRadius: 12, background: atual('explorador') ? '#f1f5f9' : '#111', color: atual('explorador') ? '#64748b' : 'white', fontWeight: 800, fontSize: 16, cursor: atual('explorador') ? 'default' : 'pointer' }}>
              {atual('explorador') ? 'Seu plano atual' : ctaTipo('explorador') === 'downgrade' ? 'Fazer downgrade' : user ? 'Começar grátis' : 'Criar conta grátis'}
            </button>
            <BotaoCompartilhar planoKey="explorador" />
          </div>
        </div>

        {/* ── Compare os planos (24/10): substitui a lista longa para quem quer comparar lado a lado.
            Texto, não preço — o preço vive nos cartões (planos_config). ── */}
        {tabelaAberta && <div id="comparar-planos" style={{ maxWidth: 860, margin: '0 auto 36px', scrollMarginTop: 90 }}>
          <h2 style={{ fontSize: 'clamp(22px,3.4vw,30px)', fontWeight: 900, color: '#111', textAlign: 'center', margin: '0 0 20px' }}>Compare os planos</h2>
          <div style={{ overflowX: 'auto', background: 'white', border: '1px solid #e2e8f0', borderRadius: 16 }}>
            <table className="tabela-planos" style={{ width: '100%', borderCollapse: 'collapse', fontSize: 15 }}>
              <thead>
                <tr style={{ background: '#f8fafc' }}>
                  {['', 'Explorador', 'Investidor Pro'].map((h, i) => (
                    <th key={h || 'rec'} style={{ textAlign: i ? 'center' : 'left', padding: '14px 14px', fontWeight: 900, color: i === 2 ? '#084BA6' : '#111', borderBottom: '1px solid #e2e8f0', whiteSpace: 'nowrap' }}>{h}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {[
                  ['Busca de leilões de imóveis em todo o Brasil', '✓', '✓'],
                  ['Busca de veículos com FIPE', '✓', '✓'],
                  ['Avisos de oportunidades por e-mail', '✓', '✓'],
                  ['Relatório de mercado + viabilidade', '—', '10/mês'],
                  ['Relatório documental e jurídico', '—', '10/mês'],
                  ['Leiloeiro, link do lote, edital e matrícula (imóveis)', '—', '✓'],
                  ['Comparativos, SAC/Price e rentabilidade do aluguel', '—', '✓'],
                  ['Leiloeiro, documentos e pátio de cada veículo', '—', '✓'],
                  ['Relatórios de veículos por IA', '—', '10/mês'],
                  ['Fred, assistente com IA no WhatsApp', 'Básico', 'Completo'],
                  ['Fred: dúvidas de leilão e conta do arremate', '—', '✓'],
                  ['Fred: busca de imóveis no seu perfil', '—', '✓'],
                  ['Relatório do imóvel pedido pelo WhatsApp', '—', '✓'],
                  ['Gerações do Índice BidPro', '—', '3/mês'],
                  ['Relatórios extras por crédito', '✓', '✓'],
                  ['Revista BidPro, uma edição por mês', '—', '✓'],
                  ['Todos os eBooks da plataforma', '—', '✓'],
                  ['Calculadora e cursos gratuitos', '✓', '✓'],
                ].map(([rec, ...cols], r) => (
                  <tr key={rec} style={{ background: r % 2 ? '#fcfdff' : 'white' }}>
                    <td style={{ padding: '12px 14px', color: '#334155', fontWeight: 600, borderBottom: '1px solid #f1f5f9' }}>{rec}</td>
                    {cols.map((c, i) => (
                      <td key={i} style={{ padding: '12px 10px', textAlign: 'center', borderBottom: '1px solid #f1f5f9', color: c === '—' ? '#64748b' : c === '✓' ? '#16a34a' : '#0f172a', fontWeight: c === '✓' ? 900 : 700, whiteSpace: 'nowrap' }}>{c}</td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {ativoPlano('assessorado') && (
            <p style={{ fontSize: 13, color: '#64748b', textAlign: 'center', margin: '12px 0 0' }}>
              A <strong style={{ color: '#c2410c' }}>Assessoria</strong> inclui tudo do Investidor Pro, sem mensalidade, enquanto estiver ativa.
            </p>
          )}
        </div>}

        {/* ── O produto à vista (29/12): números do MESMO exemplo da página /exemplo, sempre rotulados como fictícios ── */}
        <div style={{ maxWidth: 980, boxSizing: 'border-box', margin: '0 auto 28px', background: 'white', border: '1px solid #cbd5e1', borderRadius: 20, padding: '28px 32px' }}>
          <h2 style={{ fontSize: 'clamp(21px,3vw,27px)', fontWeight: 900, color: '#111', margin: '0 0 8px', lineHeight: 1.2 }}>É isto que você recebe antes de dar o lance.</h2>
          <span style={{ display: 'inline-block', background: '#fef3c7', color: '#78350f', fontSize: 13, fontWeight: 700, padding: '4px 10px', borderRadius: 8, marginBottom: 14 }}>Imóvel fictício, números ilustrativos</span>
          <div style={{ fontSize: 15.5, color: '#475569', marginBottom: 14 }}>{EXEMPLO.titulo}. Lance mínimo de {brl0(EXEMPLO.lanceMinimo)}.</div>
          <div className="grid-3" style={{ display: 'grid', gridTemplateColumns: 'repeat(3, minmax(0, 1fr))', gap: 10, marginBottom: 16 }}>
            {[
              ['Quanto vale', brl0(ex.valorMercado), '#eff6ff', '#084BA6'],
              ['Até quanto dar de lance', brl0(ex.lanceMaximo), '#f0fdf4', '#166534'],
              ['Risco encontrado', 'Condomínio em atraso', '#fff7ed', '#9a3412'],
            ].map(([rot, val, bg, cor]) => (
              <div key={rot} className="ex-item" style={{ background: bg, borderRadius: 12, padding: '12px 14px' }}>
                <div style={{ fontSize: 14, color: '#475569' }}>{rot}</div>
                <div style={{ fontSize: 18.5, fontWeight: 900, color: cor, lineHeight: 1.25 }}>{val}</div>
              </div>
            ))}
          </div>
          <button onClick={() => abrirExemplo('bloco')} style={{ background: 'none', border: '1.5px solid #0D63DB', borderRadius: 12, padding: '12px 18px', color: '#084BA6', fontWeight: 800, fontSize: 15.5, cursor: 'pointer' }}>
            Abrir o relatório de exemplo completo
          </button>
        </div>

        {/* ── Assessoria Personalizada (só logado) ── */}
        {user && (
          <div style={{ textAlign: 'center', margin: '44px 0 24px' }}>
            <h2 style={{ fontSize: 'clamp(22px,4vw,32px)', fontWeight: 900, color: '#111', margin: '0 0 10px' }}>A nossa equipe do seu lado, do lance à posse.</h2>
            <p style={{ color: '#475569', fontSize: 16, maxWidth: 520, margin: '0 auto', lineHeight: 1.6 }}>Para quem prefere ter a nossa equipe junto, da análise à posse.</p>
          </div>
        )}

        {/* O id existe também para o VISITANTE (29/12): o link da Assessoria que sai no WhatsApp (?plano=assessorado) não
            achava bloco nenhum em quem não estava logado, e a pessoa parava no topo. */}
        {!user ? (
          <div id="plano-assessorado" style={{ background: '#fffbf5', borderRadius: 20, border: '1px solid #fed7aa', padding: '28px 32px', maxWidth: 980, margin: '0 auto', boxSizing: 'border-box', scrollMarginTop: 90 }}>
            <div style={{ display: 'inline-block', background: '#ffedd5', color: '#9a3412', fontSize: 12.5, fontWeight: 800, textTransform: 'uppercase', letterSpacing: 1.2, padding: '5px 12px', borderRadius: 8, marginBottom: 12 }}>Assessoria</div>
            <h2 style={{ fontSize: 'clamp(21px,3vw,27px)', fontWeight: 900, color: '#111', margin: '0 0 10px', lineHeight: 1.2 }}>Você escolhe o objetivo. A equipe analisa, orienta o lance e acompanha até a posse.</h2>
            <p style={{ color: '#475569', fontSize: 16, lineHeight: 1.55, margin: '0 0 18px' }}>
              Para quem prefere ter a nossa equipe junto, com analistas e advogados. Inclui tudo do Investidor Pro, sem mensalidade, enquanto estiver ativa.
            </p>
            <div className="exp-itens" style={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: '10px 24px', marginBottom: 22 }}>
              {['Análise jurídica e estratégia de lance', 'Acompanhamento até a imissão de posse', 'Suporte com a documentação depois do arremate', 'Um contrato por arrematação, com até 12 meses para realizá-la'].map(t => <CheckItem key={t} txt={t} />)}
            </div>
            {/* Regra do dono (23/10): contratar exige CONTA (não exige o Pro). Visitante vai ao cadastro e volta
                direto ao card da assessoria, que logado mostra o preço. */}
            <button onClick={() => { registrarEvento('lp_cta', { alvo: 'planos_assessoria_anon' }); nav(`/login?modo=cadastro&next=${encodeURIComponent('/planos?plano=assessorado')}`); }}
              style={{ padding: '14px 22px', border: 'none', borderRadius: 12, background: '#b45309', color: 'white', fontWeight: 800, fontSize: 16, cursor: 'pointer' }}>
              Criar conta grátis e ver valores
            </button>
          </div>
        ) : (
          <div className="grid-2" style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1fr) minmax(0, 1fr)', gap: 20, maxWidth: 880, margin: '0 auto' }}>

            {/* Assessoria */}
            {ativoPlano('assessorado') && (
            <div id="plano-assessorado" style={{ scrollMarginTop: 90, background: 'white', borderRadius: 20, border: atual('assessorado') ? '2px solid #d97706' : '1px solid #fed7aa', padding: '32px 28px', display: 'flex', flexDirection: 'column', boxShadow: '0 4px 24px rgba(217,119,6,0.08)' }}>
              <div style={{ display: 'inline-block', alignSelf: 'flex-start', background: '#fff7ed', color: '#c2410c', fontSize: 12.5, fontWeight: 800, textTransform: 'uppercase', letterSpacing: 1.2, padding: '5px 12px', borderRadius: 8, marginBottom: 12 }}>Assessoria</div>
              {/* Desde 06/10 a assessoria NÃO exige o Investidor Pro (regra_negocio['assessoria.inclui_pro']):
                  todo cliente vê o preço e contrata direto — e desde 23/10 imóveis e veículos vêm
                  incluído enquanto ela está ativa (regra_negocio['assessoria.inclui_combo']). */}
              <PrecoComercial planoKey="assessorado" />
              <div style={{ fontSize: 13, color: '#64748b', marginBottom: 20 }}>1 arrematação · pagamento único</div>
              <p style={{ fontSize: 14, color: '#64748b', marginBottom: 20, lineHeight: 1.7 }}>
                Assessoria completa para 1 arrematação, da análise do imóvel até a imissão de posse. Acesso à plataforma por 12 meses, extensível até a conclusão.
              </p>
              <div style={{ flex: 1, display: 'flex', flexDirection: 'column', gap: 11, marginBottom: 28 }}>
                {['Tudo do Investidor Pro incluído: imóveis e veículos (sem mensalidade)', 'Análise jurídica e estratégia de lance', 'Acompanhamento até a imissão de posse', 'Suporte com documentação pós-arrematação', 'Registro do imóvel via plataforma (ONR)', '12 meses de acesso · extensível até a posse'].map(t => <CheckItem key={t} txt={t} />)}
              </div>
              {/* Assessoria é POR ARREMATAÇÃO (regra do dono): quem já é assessorado pode
                  contratar a PRÓXIMA operação — o Checkout valida se a atual já teve o
                  arremate sinalizado. Leilão Club não contrata avulsa (já tem ilimitada). */}
              {(() => {
                const acesso = acessoAssessoria(role);
                const ehClube = acesso === 'incluido';
                const jaAssessorado = atual('assessorado');
                return (
                  <button onClick={() => { if (!ehClube) ir('assessorado'); }} disabled={ehClube}
                    style={{ width: '100%', padding: '14px', border: 'none', borderRadius: 12, background: ehClube ? '#f1f5f9' : '#d97706', color: ehClube ? '#64748b' : 'white', fontWeight: 800, fontSize: 15, cursor: ehClube ? 'default' : 'pointer', boxShadow: ehClube ? 'none' : '0 4px 14px rgba(217,119,6,0.35)' }}>
                    {ehClube ? 'Incluído no seu plano'
                      : jaAssessorado ? 'Contratar nova arrematação →' : 'Contratar assessoria →'}
                  </button>
                );
              })()}
              <BotaoCompartilhar planoKey="assessorado" />
            </div>
            )}

            {/* Leilão Club */}
            {ativoPlano('clube') && (
            <div id="plano-clube" style={{ background: 'linear-gradient(145deg, #0f172a 0%, #1e1b4b 100%)', borderRadius: 20, border: '2px solid #6366f1', padding: '32px 28px', display: 'flex', flexDirection: 'column', position: 'relative', overflow: 'hidden', boxShadow: '0 8px 40px rgba(99,102,241,0.3)' }}>
              <div style={{ position: 'absolute', top: -30, right: -30, width: 150, height: 150, borderRadius: '50%', background: 'rgba(99,102,241,0.08)' }} />
              <div style={{ position: 'absolute', top: 20, right: 20, background: '#4f46e5', color: 'white', fontSize: 10, fontWeight: 800, padding: '4px 12px', borderRadius: 20, textTransform: 'uppercase', letterSpacing: 0.5 }}>
                Nível máximo
              </div>
              <div style={{ display: 'inline-block', alignSelf: 'flex-start', background: 'rgba(255,255,255,0.16)', color: '#ffffff', fontSize: 12.5, fontWeight: 800, textTransform: 'uppercase', letterSpacing: 1.2, padding: '5px 12px', borderRadius: 8, marginBottom: 12 }}>Leilão Club</div>
              <PrecoComercial planoKey="clube" dark mensal />
              <p style={{ fontSize: 14, color: '#c7d2fe', marginBottom: 20, lineHeight: 1.7 }}>
                Mentoria contínua com assessoria ilimitada para todas as suas arrematações. Acesso total à plataforma e à nossa equipe.
              </p>
              <div style={{ flex: 1, display: 'flex', flexDirection: 'column', gap: 11, marginBottom: 28 }}>
                {['Tudo dos planos anteriores', 'Arrematações ilimitadas com assessoria completa', 'Encontros regulares com nossos especialistas', 'Oportunidades exclusivas de leilões', 'Estratégia de portfólio personalizada', 'Suporte prioritário com analista dedicado', 'Após 12 meses: cancele a qualquer momento'].map(t => <CheckItem key={t} txt={t} light />)}
              </div>
              <button onClick={() => ir('clube')} disabled={atual('clube')}
                style={{ width: '100%', padding: '14px', border: 'none', borderRadius: 12, background: atual('clube') ? 'rgba(255,255,255,0.1)' : '#6366f1', color: atual('clube') ? '#a5b4fc' : 'white', fontWeight: 800, fontSize: 15, cursor: atual('clube') ? 'default' : 'pointer', boxShadow: atual('clube') ? 'none' : '0 4px 20px rgba(99,102,241,0.45)' }}>
                {atual('clube') ? 'Seu plano atual' : 'Entrar no Clube →'}
              </button>
              <BotaoCompartilhar planoKey="clube" dark />
            </div>
            )}
          </div>
        )}

        {/* ── Curso (29/12, 2ª volta, dono: a linha com link ficou apagada). Sem preço nem prazo: quem mostra é a página dele. ── */}
        <div id="plano-curso" className="curso-bloco" style={{ maxWidth: 980, margin: '28px auto 0', boxSizing: 'border-box', background: 'linear-gradient(135deg, #0a1633 0%, #12275a 100%)', border: '1px solid #e8b84b', borderRadius: 20, padding: '32px', scrollMarginTop: 90, display: 'grid', gridTemplateColumns: 'minmax(0, 1fr) minmax(0, 1fr)', gap: 36, alignItems: 'center' }}>
          <div>
            <div style={{ display: 'inline-block', background: '#e8b84b', color: '#1c1404', fontSize: 12.5, fontWeight: 800, textTransform: 'uppercase', letterSpacing: 1.2, padding: '5px 12px', borderRadius: 8, marginBottom: 12 }}>Curso online</div>
            <h2 style={{ fontSize: 'clamp(23px,3.2vw,31px)', fontWeight: 900, color: 'white', margin: '0 0 10px', lineHeight: 1.18, textWrap: 'balance' }}>Pronto para Arrematar em 7 dias</h2>
            <p style={{ color: '#dbeafe', fontSize: 16, lineHeight: 1.55, margin: '0 0 16px' }}>
              Para quem está começando e quer aprender antes de comprar. Um tema e uma tarefa prática por dia, com imóveis reais.
            </p>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 10, marginBottom: 22 }}>
              {['Aulas gravadas, com acesso vitalício', 'Seu Dossiê de Arrematação preenchido ao final', '1 ano de Investidor Pro incluído, com o Fred no WhatsApp'].map(t => <CheckItem key={t} txt={t} light />)}
            </div>
            <button onClick={() => { registrarEvento('lp_cta', { alvo: `planos_curso${user ? '' : '_anon'}` }); nav(LINK_CURSO); }}
              style={{ padding: '15px 24px', border: 'none', borderRadius: 12, background: '#e8b84b', color: '#1c1404', fontWeight: 800, fontSize: 16.5, cursor: 'pointer', display: 'inline-flex', alignItems: 'center', gap: 8 }}>
              Conhecer o curso <ArrowRight size={17} />
            </button>
          </div>
          <ol style={{ listStyle: 'none', margin: 0, padding: 0, display: 'flex', flexDirection: 'column', gap: 4 }}>
            {CURSO_DIAS.map((t, i) => (
              <li key={t} style={{ display: 'flex', alignItems: 'center', gap: 14, padding: '9px 0', borderBottom: i < 6 ? '1px solid rgba(255,255,255,0.14)' : 'none' }}>
                <span style={{ flexShrink: 0, width: 52, color: '#f3cd72', fontWeight: 800, fontSize: 14.5 }}>Dia {i + 1}</span>
                <span style={{ color: 'white', fontSize: 15.5, lineHeight: 1.4 }}>{t}</span>
              </li>
            ))}
          </ol>
        </div>

        {/* ── Quem somos (29/12): responde ao medo de golpe com dado que se confere. Igual ao rodapé e aos Termos. ── */}
        <div style={{ maxWidth: 980, margin: '28px auto 0', boxSizing: 'border-box', background: '#e8eef6', borderRadius: 16, padding: '20px 32px', fontSize: 15.5, color: '#334155', lineHeight: 1.6 }}>
          <strong style={{ color: '#111' }}>Confira quem somos.</strong>{' '}
          BidPro Brasil é operado por Nogueira Empreendimentos LTDA, CNPJ 02.311.492/0001-61, Feira de Santana/BA. Contato:{' '}
          <a href="mailto:contato@bidprobrasil.com.br" style={{ color: '#084BA6', fontWeight: 700, wordBreak: 'break-word' }}>contato@bidprobrasil.com.br</a>. Pagamento por cartão ou PIX.
        </div>

        {/* ── FAQ ── */}
        <div style={{ maxWidth: 720, margin: '44px auto 0' }}>
          <h3 style={{ fontSize: 26, fontWeight: 900, color: '#111', textAlign: 'center', marginBottom: 20 }}>Perguntas frequentes</h3>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            {FAQS.map((faq, i) => (
              <div key={i} style={{ background: 'white', borderRadius: 12, border: '1px solid #e2e8f0', overflow: 'hidden' }}>
                <button onClick={() => setFaqAberto(faqAberto === i ? null : i)} aria-expanded={faqAberto === i}
                  style={{ width: '100%', display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '15px 18px', background: 'none', border: 'none', cursor: 'pointer', textAlign: 'left', gap: 12 }}>
                  <span style={{ fontSize: 16, fontWeight: 700, color: '#111', lineHeight: 1.4 }}>{faq.q}</span>
                  {faqAberto === i ? <ChevronUp size={17} color="#64748b" style={{ flexShrink: 0 }} /> : <ChevronDown size={17} color="#64748b" style={{ flexShrink: 0 }} />}
                </button>
                {faqAberto === i && <div style={{ padding: '0 18px 16px', fontSize: 16, color: '#475569', lineHeight: 1.6 }}>{faq.r}</div>}
              </div>
            ))}
          </div>
        </div>

        {/* ── Tirar dúvida (vai por e-mail ao consultor) ── */}
        <div style={{ maxWidth: 560, margin: '32px auto 0', textAlign: 'center' }}>
          {!dv.open && !dv.ok && (
            <p style={{ fontSize: 15.5, color: '#475569' }}>
              Ficou com alguma dúvida?{' '}
              <span style={{ color: '#0D63DB', cursor: 'pointer', fontWeight: 700 }} onClick={() => setDv(d => ({ ...d, open: true }))}>
                Envie sua pergunta
              </span>{' '}e respondemos por e-mail.
            </p>
          )}

          {dv.open && !dv.ok && (
            <div style={{ background: 'white', border: '1px solid #e2e8f0', borderRadius: 16, padding: '22px 22px', textAlign: 'left', boxShadow: '0 2px 12px rgba(0,0,0,0.05)' }}>
              <div style={{ fontSize: 15, fontWeight: 800, color: '#111', marginBottom: 12 }}>Tirar uma dúvida</div>
              <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', marginBottom: 10 }}>
                <input value={dv.nome} onChange={e => setDv(d => ({ ...d, nome: e.target.value }))} placeholder="Seu nome"
                  style={{ flex: 1, minWidth: 160, padding: '11px 13px', border: '1px solid #e2e8f0', borderRadius: 10, fontSize: 14 }} />
                <input value={dv.email} onChange={e => setDv(d => ({ ...d, email: e.target.value }))} placeholder="Seu e-mail (para a resposta)" type="email"
                  style={{ flex: 1, minWidth: 160, padding: '11px 13px', border: '1px solid #e2e8f0', borderRadius: 10, fontSize: 14 }} />
              </div>
              <input value={dv.tel} onChange={e => setDv(d => ({ ...d, tel: e.target.value }))} placeholder="Telefone / WhatsApp (opcional)" type="tel"
                style={{ width: '100%', padding: '11px 13px', border: '1px solid #e2e8f0', borderRadius: 10, fontSize: 14, boxSizing: 'border-box', marginBottom: 10 }} />
              <textarea value={dv.msg} onChange={e => setDv(d => ({ ...d, msg: e.target.value }))} placeholder="Escreva sua dúvida…" rows={4}
                style={{ width: '100%', padding: '11px 13px', border: '1px solid #e2e8f0', borderRadius: 10, fontSize: 14, resize: 'vertical', boxSizing: 'border-box' }} />
              {dv.erro && <div style={{ color: '#b91c1c', fontSize: 13, marginTop: 8 }}>{dv.erro}</div>}
              <div style={{ display: 'flex', gap: 10, justifyContent: 'flex-end', marginTop: 12 }}>
                <button onClick={() => setDv(d => ({ ...d, open: false }))} style={{ padding: '10px 18px', border: '1px solid #e2e8f0', borderRadius: 10, background: 'white', color: '#64748b', fontWeight: 600, fontSize: 13, cursor: 'pointer' }}>Cancelar</button>
                <button onClick={enviarDuvida} disabled={dv.enviando}
                  style={{ padding: '10px 22px', border: 'none', borderRadius: 10, background: '#0D63DB', color: 'white', fontWeight: 700, fontSize: 13, cursor: dv.enviando ? 'default' : 'pointer', opacity: dv.enviando ? 0.7 : 1 }}>
                  {dv.enviando ? 'Enviando…' : 'Enviar dúvida'}
                </button>
              </div>
            </div>
          )}

          {dv.ok && (
            <div style={{ background: '#f0fdf4', border: '1px solid #bbf7d0', borderRadius: 16, padding: '22px', color: '#15803d', fontWeight: 600, fontSize: 14 }}>
              ✅ Dúvida enviada! Nossa equipe vai responder no seu e-mail em breve.
            </div>
          )}
        </div>
      </div>

      <style>{`
        @media (max-width: 768px) {
          .planos-topo { padding: 24px 16px 20px !important; }
          .planos-corpo { padding: 16px 16px 48px !important; }
          .tabela-planos { font-size: 14px !important; }
          .tabela-planos th, .tabela-planos td { padding: 11px 8px !important; white-space: normal !important; }
          .tabela-planos th + th { width: 27%; }
          .ex-item { display: flex; justify-content: space-between; align-items: center; gap: 12px; }
          .ex-item > div:last-child { text-align: right; }
          .card-pro { padding: 26px 22px !important; }
          .pro-grade, .fred-painel, .curso-bloco, .faixa-explorador { grid-template-columns: minmax(0, 1fr) !important; }
          .pro-grade { gap: 24px !important; }
          .fred-painel { padding: 20px 16px !important; gap: 18px !important; margin: 24px -8px 20px !important; }
          .pro-fim { flex-direction: column; align-items: stretch !important; gap: 8px !important; }
          .pro-fim > div { flex: none !important; }
          .faixa-explorador, .curso-bloco { padding: 24px 22px !important; gap: 20px !important; }
          .exp-itens { grid-template-columns: minmax(0, 1fr) !important; }
          .faixa-explorador .exp-itens { grid-template-columns: repeat(2, minmax(0, 1fr)) !important; gap: 10px 12px !important; }
          .so-desktop { display: none; }
          .curso-bloco li { padding: 6px 0 !important; }
          .grid-2 { grid-template-columns: 1fr !important; }
          .grid-3 { grid-template-columns: 1fr !important; }
        }
      `}</style>
      {/* 11/12 (dono): visitante que não cria a conta aqui pode falar com a gente; a IA oferece a conta grátis. */}
      {!user && <BotaoWhatsappLp origem="planos" caminho={caminho} soIcone mobile={typeof window !== 'undefined' && window.innerWidth < 768} />}
    </div>
  );
}
