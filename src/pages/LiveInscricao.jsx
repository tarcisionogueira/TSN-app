import React, { useState, useEffect, useMemo, useRef } from 'react';
import { useParams } from 'react-router-dom';
import { supabase } from '../utils/supabase';
import { lerMarketing, metaTrack, openaiTrack } from '../utils/marketing';
import { lerRef } from '../utils/ref';
import ConvideAmigo from '../components/ConvideAmigo';
import { validarNomeCadastro } from '../lib/nome';
import { validarTelefone, limparTelefone, formatarTelefone } from '../lib/telefone';
import CidadeAutocomplete from '../components/CidadeAutocomplete';
import { NAVY, LATAO, AZUL } from '../utils/marca';

// Sora: display com caráter, sem cair no Inter/Space Grotesk que toda landing usa.
const FONTE = "'Sora', system-ui, -apple-system, sans-serif";

// PADRÃO, não fonte única. O número que vale é o do evento (eventos_live.whatsapp_direto),
// devolvido pela inscrição: variável VITE_ é compilada no bundle, então trocar o número
// exigiria um deploy novo — numa página de campanha isso é número errado no ar. A env var
// segue valendo para eventos sem número próprio (e é a mesma que o chat de suporte usa).

// Cookie `_fbp`, escrito pelo próprio Meta Pixel. Vai junto da inscrição para o Lead do
// servidor poder casar o mesmo navegador — sem ele o evento chega, mas casa com menos gente.
function lerFbp() {
  try {
    if (typeof document === 'undefined') return null;
    const m = document.cookie.match(/(?:^|;\s*)_fbp=([^;]+)/);
    return m ? decodeURIComponent(m[1]) : null;
  } catch { return null; }
}

/**
 * /live/:slug — landing de inscrição da aula ao vivo.
 *
 * Página PÚBLICA e de campanha: o único trabalho dela é transformar visita em inscrito.
 * Por isso o formulário fica acima da dobra, pede três campos e nada mais, e não há menu
 * nem link para sair — cada saída daqui é um inscrito a menos.
 *
 * A confirmação acontece NESTA tela (não redireciona): é ali que entra o grupo de
 * WhatsApp, que é onde o lançamento realmente acontece.
 *
 * /admin/live-preview/:slug (20/09) — MESMO componente, prop `adminPreview`: troca a RPC
 * para `live_proxima_preview` (ignora `ativo`, exige role admin no banco) e liga uma faixa
 * de aviso no topo. Existe pra revisar um rascunho de lançamento sem publicá-lo — a rota
 * pública só enxerga evento com `ativo=true`.
 */

function useContagem(alvo) {
  const [agora, setAgora] = useState(() => Date.now());
  useEffect(() => {
    // Um tique por segundo. `alvo` no passado para o relógio: evento que já começou não
    // precisa de contagem, e deixar o intervalo rodando à toa gasta bateria no celular.
    const t = alvo ? new Date(alvo).getTime() : 0;
    if (!t || t <= Date.now()) return undefined;
    const id = setInterval(() => setAgora(Date.now()), 1000);
    return () => clearInterval(id);
  }, [alvo]);
  return useMemo(() => {
    const t = alvo ? new Date(alvo).getTime() : 0;
    const resta = t - agora;
    if (!t) return null;
    if (resta <= 0) return { comecou: true };
    const s = Math.floor(resta / 1000);
    return {
      comecou: false,
      dias: Math.floor(s / 86400),
      horas: Math.floor((s % 86400) / 3600),
      min: Math.floor((s % 3600) / 60),
      seg: s % 60,
    };
  }, [alvo, agora]);
}



export default function LiveInscricao({ adminPreview = false }) {
  const { slug } = useParams();
  const [evento, setEvento] = useState(null);
  const [carregando, setCarregando] = useState(true);
  const [erroCarga, setErroCarga] = useState(false);
  const [inscritos, setInscritos] = useState(null);
  const [form, setForm] = useState({ nome: '', email: '', whatsapp: '', cidade: '', uf: '' });
  // null = ainda carregando a base do IBGE; 0 = a base NÃO veio. Só no segundo caso o
  // campo de UF reaparece — sem ele, quem se inscreve com o IBGE fora ficaria sem estado
  // e cairia fora de todos os filtros de proximidade, calado.
  const [cidadesCarregadas, setCidadesCarregadas] = useState(null);
  const [numeros, setNumeros] = useState(null);
  const [enviando, setEnviando] = useState(false);
  const [erro, setErro] = useState('');
  const [pronto, setPronto] = useState(null);
  // Aba do WhatsApp, aberta em BRANCO ainda dentro do clique síncrono do usuário (11/09,
  // pedido do dono: "num único clique"). Não existe API de WhatsApp que entre a pessoa no
  // grupo sozinha — quem confirma "Participar" é sempre um humano dentro do app, e é
  // proteção antiabuso da própria Meta, não algo que dê para contornar (mesmo motivo
  // documentado em api/admin-whatsapp-fila.js). O que dá para tirar do caminho é a SEGUNDA
  // decisão da pessoa no NOSSO site: abrir a aba já no clique do formulário, e só apontar
  // ela para o link do grupo quando a resposta chegar, em vez de esperar a pessoa notar e
  // clicar um botão novo. `window.open` fora do gesto de clique (ex.: depois do `await`) é
  // bloqueado por popup blocker na maioria dos navegadores — por isso abre ANTES do fetch.
  const waTabRef = useRef(null);
  // ── CTA FIXO: por que existe (01/09) ────────────────────────────────────────────────
  // Medido renderizando a página, não estimado. O botão "Quero participar" fica ABAIXO da
  // dobra em TODOS os tamanhos testados — iPhone SE 375x667: y=1047 (380px abaixo);
  // iPhone 14 390x844: y=943; desktop 1280x800: y=964. Tirar o menu do site já subiu tudo
  // 63px e não resolveu: com quatro campos, o botão não cabe na primeira tela de um
  // celular pequeno, e comprimir o herói até caber destruiria a promessa que faz a pessoa
  // querer se inscrever.
  //
  // Então a saída não é subir o botão, é ter UM sempre visível. Ele aparece só quando o
  // formulário está FORA de vista — enquanto o formulário está na tela, dois botões
  // dividiriam o mesmo clique (a lição do segundo botão verde, 31/08).
  const formRef = useRef(null);
  const [formVisivel, setFormVisivel] = useState(true);

  useEffect(() => {
    let cancelado = false;
    (async () => {
      // O `error` é checado: numa página de campanha, "evento não encontrado" impresso por
      // causa de falha de rede manda embora quem clicou no anúncio — e o clique já foi pago.
      // `live_proxima` em vez da tabela: ela resolve a recorrência e devolve a data da
      // PRÓXIMA aula. Assim o link da campanha (bio, anúncio, ManyChat) nunca precisa mudar
      // — e link que muda é link que uma hora aponta para página morta com anúncio pago rodando.
      // Prévia admin chama a função IRMÃ (ignora `ativo`, exige role admin no banco) — a
      // pública nunca vê rascunho, e o dono não depende de publicar pra revisar o texto.
      const { data, error } = await supabase.rpc(adminPreview ? 'live_proxima_preview' : 'live_proxima', { p_slug: slug });
      if (cancelado) return;
      if (error) setErroCarga(true);
      setEvento(data || null);
      setCarregando(false);
      if (data) {
        const { data: n } = await supabase.rpc('live_inscritos', { p_slug: slug }); // padrao-ok: prova social opcional — sem o número a página funciona igual
        if (!cancelado) setInscritos(typeof n === 'number' ? n : null);
        // Números do acervo, vivos. Se não vierem, a faixa some — número de credencial
        // é o tipo de coisa que não pode aparecer errado nem por um dia.
        const { data: num } = await supabase.rpc('live_plataforma_numeros'); // padrao-ok: faixa de credencial opcional — sem os números a página funciona igual
        if (!cancelado) setNumeros(num && num.lotes ? num : null);
      }
    })();
    return () => { cancelado = true; };
  }, [slug, adminPreview]);

  const contagem = useContagem(evento?.data_hora);

  // IntersectionObserver e não `scroll`: o listener de rolagem dispara dezenas de vezes por
  // segundo no celular e é justamente onde a página de campanha não pode gastar. Sem suporte
  // ao observer (navegador antigo), `formVisivel` fica `true` e o CTA fixo simplesmente não
  // aparece — a página segue igual ao que era, nunca pior.
  useEffect(() => {
    const el = formRef.current;
    if (!el || typeof IntersectionObserver === 'undefined') return undefined;
    const obs = new IntersectionObserver(
      ([e]) => setFormVisivel(e.isIntersecting),
      // SEM rootMargin, e isso foi medido, não escolhido por gosto. Com uma margem negativa
      // embaixo existe uma faixa de rolagem em que o card já apareceu MAS ainda não conta
      // como visível — e aí a barra, que é `position:fixed`, cobre justamente o topo do
      // formulário para onde ela manda a pessoa ir. `paddingBottom` não resolve: reserva
      // espaço no FIM da página, não no meio. Com a margem zerada os dois nunca coexistem:
      // a barra só existe enquanto o card está inteiramente fora da tela — que é onde ela
      // tem trabalho a fazer, já que abaixo do formulário há ~4,9 telas de página.
      undefined,
    );
    obs.observe(el);
    return () => obs.disconnect();
  }, [evento, pronto]);

  function irParaOForm() {
    const el = formRef.current;
    if (!el) return;
    el.scrollIntoView({ behavior: 'smooth', block: 'center' });
    // Foca o primeiro campo depois da rolagem. Sem o foco, quem clica chega até o
    // formulário e ainda precisa de um segundo toque para começar a escrever.
    setTimeout(() => { try { el.querySelector('input')?.focus({ preventScroll: true }); } catch { /* nao trava a rolagem */ } }, 420);
  }

  async function inscrever(e) {
    e.preventDefault();
    setErro('');
    // MESMA RÉGUA DO CADASTRO, e de propósito (27/08). Aqui não é rigor por rigor: o nome
    // vai para o contrato e para a conta que nasce nesta inscrição, e o WhatsApp é por onde
    // sai o link da sala. `validarNomeCadastro` aceita só o nome (cadastro grátis, 11/11); `validarTelefone` já
    // recusa dígito a menos ou a mais. Reusar as duas em vez de escrever régua nova é o que
    // impede a landing de virar a porta dos fundos por onde entra o dado que o resto do
    // sistema recusa — foi assim que a inscrição de teste do dono gravou "tarcisio" sozinho.
    const vn = validarNomeCadastro(form.nome);
    if (!vn.ok) return setErro(vn.erro);
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(form.email.trim())) return setErro('Informe um e-mail válido.');
    if (!limparTelefone(form.whatsapp)) return setErro('Informe o seu WhatsApp com DDD.');
    const vt = validarTelefone(form.whatsapp);
    if (!vt.ok) return setErro(vt.erro);
    if (form.cidade.trim().length < 2) return setErro('Informe a sua cidade.');
    setEnviando(true);
    // Abre a aba AGORA, ainda dentro do clique — depois do `await` o navegador não deixa
    // mais (não é gesto do usuário do ponto de vista dele). Fica em branco até a inscrição
    // confirmar; se der erro ou a aula não tiver grupo, fecha sozinha logo abaixo.
    try { waTabRef.current = window.open('', '_blank'); } catch { waTabRef.current = null; }
    try {
      const mkt = lerMarketing() || {};
      const r = await fetch('/api/live-inscrever', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        // `_fbp` só existe no navegador (é cookie que o próprio Pixel escreve) e é um dos
        // campos que mais levantam a correspondência do Lead no Meta. O servidor não tem como
        // obtê-lo sozinho, então ele viaja junto da inscrição.
        // `ref`: o código do parceiro que divulgou a aula. Vem do localStorage (janela de 30
        // dias, gravada pelo AuthContext em qualquer ponto de entrada), e não da URL — assim
        // vale mesmo se a pessoa abriu o link do parceiro, saiu e voltou depois para se
        // inscrever. Quem resolve o código e grava o vínculo é o servidor, na criação da conta.
        body: JSON.stringify({ slug, ...form, utm: mkt, fbp: lerFbp(), ref: lerRef() || null }),
      });
      const j = await r.json().catch(() => ({}));
      // `.ok` checado ANTES de comemorar: dizer "inscrito" sobre uma resposta de erro é
      // prometer uma vaga que não existe, e isso só aparece no dia da aula.
      if (!r.ok || j?.error) throw new Error(j?.error || 'Não foi possível concluir a inscrição.');
      setPronto(j);
      setInscritos(n => (typeof n === 'number' ? n + 1 : n));
      // Aponta a aba já aberta para o grupo (ou fecha, se esta aula não tiver grupo
      // cadastrado — nunca manda a pessoa para uma aba em branco).
      if (waTabRef.current && !waTabRef.current.closed) {
        if (j?.link_grupo) { try { waTabRef.current.location = j.link_grupo; } catch { /* padrao-ok: aba pode ter sido fechada pelo usuário no meio do caminho — o botão manual continua na tela como reserva */ } }
        else { try { waTabRef.current.close(); } catch { /* padrao-ok: fechar aba best-effort, sem grupo cadastrado nada a mostrar nela */ } }
      }
      // ── Meta: Lead do NAVEGADOR ────────────────────────────────────────────
      // Só DEPOIS do `.ok` — o evento descreve uma inscrição que existe, não uma tentativa.
      // O `event_id` vem do SERVIDOR (`lead_event_id`): os dois lados mandam o mesmo id e o
      // Meta conta UMA conversão. É o par do envio via Conversions API, que é o que continua
      // chegando quando bloqueador de anúncio, iOS ou aba fechada matam este beacon.
      // `metaTrack` é no-op enquanto o pixel não estiver ligado, e o try/catch garante que
      // marketing jamais derrube a confirmação de vaga que a pessoa está vendo na tela.
      try {
        metaTrack('Lead', { content_name: slug, content_category: 'aula_ao_vivo', currency: 'BRL', value: 0 }, j?.lead_event_id);
        // OpenAI Ads (ChatGPT Ads): a MESMA inscrição, no mesmo instante e sob a mesma
        // condição do `.ok`. É este evento que permite sair do CPC e usar oCPC — sem ele o
        // leilão do canal só sabe otimizar por clique, que é comprar curioso.
        openaiTrack('lead_created', { type: 'customer_action' });
      } catch { /* nunca quebra a inscrição */ }
    } catch (err) {
      setErro(err?.message || 'Não foi possível concluir a inscrição.');
      // Inscrição falhou — não há grupo nenhum para mostrar. Fecha a aba em branco em vez
      // de deixar a pessoa com uma aba vazia enquanto lê a mensagem de erro nesta tela.
      if (waTabRef.current && !waTabRef.current.closed) { try { waTabRef.current.close(); } catch { /* padrao-ok: fechamento best-effort */ } }
    }
    setEnviando(false);
  }

  if (carregando) {
    return <div style={{ minHeight: '100vh', background: NAVY, display: 'flex', alignItems: 'center', justifyContent: 'center', color: '#94a3b8', fontSize: 14 }}>Carregando…</div>;
  }

  if (!evento) {
    return (
      <div style={{ minHeight: '100vh', background: NAVY, color: '#e2e8f0', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 24 }}>
        <div style={{ textAlign: 'center', maxWidth: 420 }}>
          <div style={{ fontSize: 42, marginBottom: 14 }}>{erroCarga ? '⚠️' : '📅'}</div>
          <h1 style={{ fontSize: 22, margin: '0 0 10px' }}>
            {erroCarga ? 'Não conseguimos carregar esta página' : adminPreview ? 'Rascunho não encontrado' : 'Esta aula não está com inscrições abertas'}
          </h1>
          <p style={{ fontSize: 14.5, color: '#94a3b8', lineHeight: 1.6, margin: '0 0 20px' }}>
            {erroCarga
              ? 'Foi uma falha momentânea de conexão nossa — a aula continua de pé.'
              : adminPreview
                ? 'Confira o slug na URL, e se está logado como admin — só admin enxerga rascunho.'
                : 'Acompanhe o Instagram do BidPro Brasil para saber da próxima.'}
          </p>
          {erroCarga && (
            <button onClick={() => window.location.reload()}
              style={{ padding: '12px 24px', background: LATAO, color: NAVY, border: 'none', borderRadius: 10, fontWeight: 800, fontSize: 14, cursor: 'pointer' }}>
              Tentar de novo
            </button>
          )}
        </div>
      </div>
    );
  }

  // Acento da marca, não do cadastro do evento — mesma decisão de 26/08.
  const cor = LATAO;
  const quando = new Date(evento.data_hora).toLocaleString('pt-BR', {
    timeZone: 'America/Bahia', weekday: 'long', day: '2-digit', month: 'long', hour: '2-digit', minute: '2-digit',
  });

  // "até quarta" em vez de "até dia 2": quem se inscreve pensa no dia da semana, e é
  // assim que a aula vai ser lembrada.
  const diaSemanaCurto = new Date(evento.data_hora)
    .toLocaleDateString('pt-BR', { timeZone: 'America/Bahia', weekday: 'long' })
    .replace('-feira', '');

  // VAGAS REAIS, não fabricadas (05/09). `vagas_max` já existia na tabela e nunca foi lido
  // em lugar nenhum do front — fica null enquanto ninguém definir um teto, e a faixa abaixo
  // simplesmente não aparece (mesmo princípio de `numeros`/`imagens`: sem dado, sem seção).
  // NÃO copiamos a escassez do concorrente ("vagas limitadas") porque ali é texto solto sem
  // teto nenhum por trás — aqui só mostra quando existe um limite de verdade.
  const vagasRestantes = typeof evento.vagas_max === 'number'
    ? Math.max(0, evento.vagas_max - (typeof inscritos === 'number' ? inscritos : 0))
    : null;

  const Bloco = ({ v, l }) => (
    // minWidth 54 (era 62): a 375px de largura os quatro blocos com gap 14 somavam 378px
    // contra 331px úteis, e o contador quebrava em DUAS linhas — "01 10 16" em cima e
    // "26 SEG" embaixo. Fica feio e, pior, come ~60px de altura logo acima do formulário.
    <div style={{ textAlign: 'center', minWidth: 54 }}>
      <div style={{ fontSize: 30, fontWeight: 900, color: '#fff', fontVariantNumeric: 'tabular-nums', lineHeight: 1 }}>
        {String(v).padStart(2, '0')}
      </div>
      <div style={{ fontSize: 10, color: '#8FA4BF', textTransform: 'uppercase', letterSpacing: 1.2, marginTop: 6, fontWeight: 700 }}>{l}</div>
    </div>
  );

  // Passos do que vai acontecer na aula. Numerados porque é SEQUÊNCIA de verdade — uma
  // coisa depende da anterior —, não decoração.
  // Reescrito em 20/09 para o lançamento de 15/11 (parceria Érico Rocha): a Roma é "comprar
  // imóvel de leilão por até metade do preço" — os 4 passos constroem ATÉ ela, e o último
  // abre um laço (o passo a passo completo vem na aula) em vez de fechar tudo aqui.
  const PASSOS = [
    { t: 'O que separa metade do preço de prejuízo', d: 'A lógica por trás do desconto real — como ler um edital e saber, em minutos, se vale a pena.' },
    { t: 'Busca ao vivo, na sua cidade', d: 'Abro a plataforma e procuro oportunidade real na sua frente, com os filtros que eu uso de verdade.' },
    { t: 'Da avaliação ao lance máximo', d: 'Calculamos juntos, num imóvel real, o teto que preserva a sua margem.' },
    { t: 'O caminho depois da aula', d: 'O passo a passo completo para transformar isso em rotina — reservado para quem estiver ao vivo.' },
  ];

  // ── COMO VOCÊ PAGA (20/09) ────────────────────────────────────────────
  // Pedido do dono: trazer as formas de pagamento como FATO positivo, não como resposta a uma
  // objeção que a própria página levanta antes — nenhum card começa admitindo um medo ("você
  // deve estar pensando que precisa de todo o dinheiro..."), cada um só afirma o que é possível.
  // "Quando o leilão permite"/"em muitos extrajudiciais" em vez de "sempre": nem toda praça
  // oferece as três modalidades, e prometer isso de forma universal seria a mesma promessa
  // vazia que o resto da página evita (ScoreRisco, "não é isento de risco").
  const FORMAS_PAGAMENTO = [
    { t: 'Sinal + saldo financiado', d: 'Você entra com o sinal e financia o restante, como um financiamento comum — sem precisar do valor cheio na hora do lance.' },
    { t: 'Sinal parcelado, sem juros', d: 'Em muitos extrajudiciais, o próprio sinal pode ser parcelado direto com o leiloeiro — sem juros, sem comprovar renda ou saldo em conta.' },
    { t: 'À vista, com o desconto máximo', d: 'Quem paga à vista puxa o maior desconto do lote — é a modalidade de maior margem.' },
  ];

  // ── QUALIFICAÇÃO (05/09, reescrita 20/09) ───────────────────────────────
  // Adicionado depois de comparar com a LP de um concorrente: ele filtra por capital mínimo
  // (R$85 mil) antes de deixar entrar — decisão do dono foi NÃO copiar isso (encolheria o
  // topo de funil, já que o BidPro atende faixa mais ampla que a mentoria de ticket alto
  // dele). Fica só a qualificação por INTENÇÃO/dor, sem gate de dinheiro nenhum.
  // Reescrita em 20/09: o lançador apontou que a versão anterior CONSTRUÍA objeção dentro da
  // própria abordagem (ex.: "sem saber se tinha risco jurídico" planta o medo antes de vender
  // o benefício). Os três itens agora são três AVATARES — pontos de entrada diferentes que
  // convergem na mesma Roma — liderados pelo desejo, não pelo receio.
  const QUALIFICA = [
    'Você sonha em ter o seu primeiro imóvel — ou o próximo — e quer pagar bem menos do que ele vale.',
    'Você já olhou edital de leilão sozinho e quer aprender a enxergar, em minutos, qual vale a pena arrematar.',
    'Você quer transformar leilão em rotina de investimento, com processo e tecnologia — não em garimpo de sorte.',
  ];
  // O último item é ressalva, não frase de efeito: dizer que leilão "não é isento de risco"
  // é coerente com o resto do produto (é a mesma honestidade do ScoreRisco e da documental) —
  // prometer lucro garantido é o tipo de promessa que esta base inteira evita fazer.
  const NAO_VAI_VER = [
    'Teoria solta, sem aplicação — vamos abrir a ferramenta e mexer num imóvel real.',
    'Promessa de que todo imóvel compensa — mostro também quando o número manda NÃO arrematar.',
    'Promessa de lucro garantido — leilão é oportunidade real, não é isento de risco.',
  ];

  return (
    // `paddingBottom` quando a barra está no ar: ela é `position:fixed` e, sem reservar a
    // altura dela, tapa o que estiver embaixo — inclusive o título "Garanta a sua vaga" do
    // próprio formulário, que é justamente para onde ela manda a pessoa ir.
    <div style={{ minHeight: '100vh', background: NAVY, color: '#EAF0F8', fontFamily: FONTE,
      paddingBottom: (!pronto && !formVisivel) ? 92 : 0 }}>
      <style>{`@import url('https://fonts.googleapis.com/css2?family=Sora:wght@400;600;700;800&display=swap');`}</style>

      {/* ── FAIXA DE PRÉVIA (20/09) ──────────────────────────────────────────
          Só existe em /admin/live-preview/:slug. Lembra que ninguém de fora vê isto — o
          evento pode estar `ativo=false` (é exatamente o caso do rascunho de 15/11) — e que
          qualquer inscrição feita aqui é REAL (mesmo endpoint, mesmo banco, mesmo WhatsApp). */}
      {adminPreview && (
        <div style={{ position: 'sticky', top: 0, zIndex: 1100, background: '#7c2d12', color: '#fff', fontSize: 12.5, fontWeight: 700, textAlign: 'center', padding: '8px 14px' }}>
          PRÉVIA ADMIN — {evento.ativo ? 'este evento já está ATIVO' : 'rascunho, fora do ar para o público'} · inscrição aqui é real
        </div>
      )}

      {/* ── HERO, centralizado ────────────────────────────────────────────────
          Centralizado de propósito: numa página de campanha o olho entra pelo meio,
          e texto alinhado à esquerda com o formulário ao lado divide a atenção logo
          no momento em que ela precisa estar inteira na promessa. */}
      <div style={{ maxWidth: 760, margin: '0 auto', padding: '56px 22px 0', textAlign: 'center' }}>
        <div style={{ display: 'inline-block', background: `${cor}1F`, border: `1px solid ${cor}55`, color: cor, fontSize: 11.5, fontWeight: 700, letterSpacing: 1.5, textTransform: 'uppercase', padding: '7px 15px', borderRadius: 30, marginBottom: 22 }}>
          Aula ao vivo · gratuita{evento.recorrencia === 'semanal' ? ' · toda quarta' : ''}
        </div>
        <h1 style={{ fontSize: 'clamp(30px,5.4vw,50px)', fontWeight: 800, lineHeight: 1.1, letterSpacing: '-0.025em', margin: '0 0 18px', color: '#fff', textWrap: 'balance' }}>
          {evento.titulo}
        </h1>
        {evento.subtitulo && (
          <p style={{ fontSize: 'clamp(16px,2.1vw,19.5px)', color: '#B9C8DC', lineHeight: 1.6, margin: '0 auto 26px', maxWidth: '54ch' }}>
            {evento.subtitulo}
          </p>
        )}
        <div style={{ fontSize: 15.5, color: '#fff', fontWeight: 600, marginBottom: 4, textTransform: 'capitalize' }}>{quando}</div>
        <div style={{ fontSize: 13, color: '#8FA4BF' }}>
          Horário de Brasília · {evento.duracao_min || 90} minutos
          {typeof inscritos === 'number' && inscritos >= 5 && ` · ${inscritos} inscritos`}
        </div>
        {vagasRestantes !== null && vagasRestantes > 0 && (
          <div style={{ display: 'inline-block', marginTop: 12, background: `${cor}1F`, border: `1px solid ${cor}55`, color: cor, fontSize: 12.5, fontWeight: 700, padding: '6px 14px', borderRadius: 30 }}>
            Restam {vagasRestantes} {vagasRestantes === 1 ? 'vaga' : 'vagas'} para esta turma
          </div>
        )}

        {contagem && !contagem.comecou && (
          <div style={{ display: 'flex', gap: 10, marginTop: 24, padding: '16px 12px', background: 'rgba(255,255,255,0.05)', border: '1px solid rgba(255,255,255,0.1)', borderRadius: 14, justifyContent: 'center', flexWrap: 'wrap' }}>
            <Bloco v={contagem.dias} l="dias" /><Bloco v={contagem.horas} l="horas" />
            <Bloco v={contagem.min} l="min" /><Bloco v={contagem.seg} l="seg" />
          </div>
        )}
        {contagem?.comecou && (
          <div style={{ marginTop: 26, padding: '15px 20px', background: '#166534', borderRadius: 12, fontWeight: 700, fontSize: 15.5 }}>
            🔴 A aula está começando — inscreva-se para receber o link
          </div>
        )}
      </div>

      {/* ── FORMULÁRIO, centralizado logo abaixo da promessa ─────────────────── */}
      <div ref={formRef} style={{ maxWidth: 470, margin: '32px auto 0', padding: '0 22px' }}>
        <div style={{ background: '#fff', color: '#0f172a', borderRadius: 18, padding: '28px 26px', boxShadow: '0 14px 50px rgba(0,0,0,0.35)' }}>
          {pronto ? (
            <div style={{ textAlign: 'center' }}>
              <div style={{ fontSize: 42, marginBottom: 10 }}>✅</div>
              <h2 style={{ fontSize: 22, fontWeight: 800, margin: '0 0 8px' }}>Vaga garantida!</h2>
              <p style={{ fontSize: 14.5, color: '#475569', lineHeight: 1.6, margin: '0 0 18px' }}>
                Enviamos a confirmação para <strong>{form.email}</strong>.
                {pronto.contaNova && ' Criamos também o seu acesso à plataforma — o e-mail traz o link para definir a senha.'}
              </p>
              {pronto.link_grupo && (
                <>
                  {/* A aba do WhatsApp já foi aberta sozinha (waTabRef, aberta no clique do
                      formulário) — este texto/botão é o AVISO de que ela abriu (pode ter
                      ficado atrás da janela) e a RESERVA para quando o navegador bloqueou a
                      aba (Safari/Firefox às vezes bloqueiam mesmo a técnica de abrir em
                      branco antes do fetch). Nunca dá para confirmar "entrou" — só o clique
                      dentro do próprio WhatsApp confirma, e isso é fora do nosso alcance. */}
                  <p style={{ fontSize: 14.5, color: '#0f172a', fontWeight: 600, margin: '0 0 12px' }}>
                    Abrimos o WhatsApp numa aba nova — é só confirmar lá dentro para entrar no grupo
                    e receber o link da sala e o lembrete. Não abriu? Toque aqui:
                  </p>
                  <a href={pronto.link_grupo} target="_blank" rel="noopener noreferrer"
                    style={{ display: 'block', textAlign: 'center', background: '#16a34a', color: '#fff', textDecoration: 'none', padding: '15px', borderRadius: 12, fontWeight: 800, fontSize: 15.5 }}>
                    Entrar no grupo do WhatsApp →
                  </a>
                </>
              )}

              {/* ── POR QUE NÃO HÁ UM SEGUNDO BOTÃO VERDE AQUI (01/09) ───────
                  Existia um "Falar comigo no WhatsApp" logo abaixo do grupo, com a ideia de
                  abrir conversa individual. Foi REMOVIDO a pedido do dono, e a razão vale
                  ficar escrita para ninguém recolocar sem pensar: dois botões verdes,
                  colados, com o mesmo peso visual, dividem exatamente o clique que não pode
                  ser perdido. O grupo é onde sai o link da sala e o lembrete — quem cai na
                  conversa individual em vez do grupo depende de alguém responder um a um
                  para não perder a aula.
                  O mesmo raciocínio já governa a ordem do resto desta tela: "explorar a
                  plataforma" e "convide um amigo" ficam abaixo, com contorno e não
                  preenchidos, para não competirem com o verde. */}

              {/* ── ENQUANTO A AULA NÃO CHEGA ────────────────────────────────
                  A conta já foi criada na inscrição — só falta a pessoa saber disso e usar.
                  Uma semana de espera sem nada para fazer é uma semana esfriando; quem entra
                  e mexe na plataforma chega na aula entendendo do que eu vou falar.
                  Fica DEPOIS do grupo de propósito: o grupo é o passo que não pode ser
                  perdido, e dois botões de mesmo peso dividiriam o clique. */}
              <div style={{ marginTop: 22, paddingTop: 20, borderTop: '1px solid #e5e7eb', textAlign: 'left' }}>
                <div style={{ fontSize: 15, fontWeight: 700, color: '#0f172a', marginBottom: 6 }}>
                  Quer ir se familiarizando até {diaSemanaCurto}?
                </div>
                <p style={{ fontSize: 13.5, color: '#475569', lineHeight: 1.6, margin: '0 0 14px' }}>
                  Seu acesso ao BidPro Brasil já está criado. É a ferramenta que eu vou usar ao vivo
                  para localizar e avaliar leilões no país inteiro — entre e procure
                  {form.cidade ? <> em <strong>{form.cidade}</strong></> : ' na sua cidade'}.
                </p>
                {/* 11/09, achado do dono: este link era uma URL CRUA sem token — abria
                    "Link inválido ou expirado" pra todo mundo, sempre. `link_acesso` (vindo
                    de api/live-inscrever.js) é um link de acesso de verdade, gerado pela
                    própria Supabase — clicar já autentica e cai direto no acervo filtrado
                    pela cidade dela (RedefinirSenha.jsx ganhou a opção de pular a troca de
                    senha e ir direto pra lá). Sem `link_acesso` (falha rara na geração),
                    cai no login normal — nunca pior do que era. */}
                {/* 19/10: o link de acesso saiu da resposta da API (autenticava quem inscrevesse o e-mail
                    de outra pessoa). Ele chega só no e-mail de confirmação. */}
                <p style={{ fontSize: 12.5, color: '#475569', lineHeight: 1.6, margin: '0 0 10px' }}>
                  O link para criar a sua senha foi para o seu e-mail.
                </p>
                <a href="/#/login"
                  style={{ display: 'block', textAlign: 'center', background: '#fff', color: AZUL, border: `2px solid ${AZUL}`, textDecoration: 'none', padding: '13px', borderRadius: 12, fontWeight: 800, fontSize: 15 }}>
                  Acessar a plataforma e explorar →
                </a>
              </div>

              {/* CONVIDE UM AMIGO — aqui, e não noutro lugar, porque este é o instante de maior
                  disposição para compartilhar: a pessoa acabou de garantir a vaga e ainda está
                  com o WhatsApp na mão. Fica por ÚLTIMO de propósito: o grupo do WhatsApp é o
                  passo que não pode ser perdido, e um botão verde de igual peso acima dele
                  dividiria o clique que mais importa. */}
              <ConvideAmigo codigo={pronto.codigo_indicacao} aula={{ slug, data_hora: evento.data_hora }} alinhamento="center" />
            </div>
          ) : (
            <form onSubmit={inscrever}>
              <h2 style={{ fontSize: 20, fontWeight: 800, margin: '0 0 4px', textAlign: 'center' }}>Garanta a sua vaga</h2>
              <p style={{ fontSize: 13.5, color: '#64748b', margin: '0 0 20px', textAlign: 'center' }}>
                É gratuito. Leva 20 segundos.<br />
                {/* Dizer POR QUE pedimos a cidade: campo sem motivo aparente é o que faz a
                    pessoa desistir no meio do formulário. */}
                <span style={{ fontSize: 12.5 }}>A cidade é para eu buscar imóveis perto de você, ao vivo.</span>
              </p>
              {[
                { k: 'nome', ph: 'Nome e sobrenome', type: 'text', mode: undefined, ac: 'name', max: 80 },
                { k: 'email', ph: 'Seu melhor e-mail', type: 'email', mode: 'email', ac: 'email', max: 160 },
                // `max: 15` é o tamanho de "(11) 91234-5678" JÁ formatado, e `formatarTelefone`
                // (a MESMA função de src/lib/telefone.js, não uma cópia) corta em 11 dígitos:
                // o campo para de aceitar dígito sobrando na origem, em vez de só reclamar
                // depois que a pessoa terminou de digitar. Ela também tira o "+55" que o
                // autopreenchimento do celular insere — sem isso o número vira outro, calado.
                { k: 'whatsapp', ph: 'WhatsApp com DDD', type: 'tel', mode: 'tel', ac: 'tel', max: 15, mascara: formatarTelefone },
              ].map(f => (
                <input key={f.k} type={f.type} inputMode={f.mode} autoComplete={f.ac} placeholder={f.ph} maxLength={f.max}
                  value={form[f.k]}
                  onChange={e => setForm({ ...form, [f.k]: f.mascara ? f.mascara(e.target.value) : e.target.value })}
                  style={{ width: '100%', padding: '14px 16px', border: '1px solid #cbd5e1', borderRadius: 11, fontSize: 16, marginBottom: 10, boxSizing: 'border-box', color: '#0f172a', fontFamily: 'inherit' }} />
              ))}
              {/* UM campo só: a pessoa digita e escolhe "Cidade - UF" da base do IBGE, e a UF
                  vem junto. Dois campos separados produziam grafia livre e UF em branco — e
                  cidade sem estado não casa com nenhum filtro de proximidade da Busca, que é
                  exatamente o que eu prometo fazer ao vivo com o endereço dela. */}
              <CidadeAutocomplete
                value={form.cidade}
                placeholder="Sua cidade (comece a digitar)"
                onListaPronta={setCidadesCarregadas}
                onSelect={({ cidade, uf }) => setForm(f => ({ ...f, cidade, uf: uf || f.uf }))}
                style={{ marginBottom: 10 }}
                inputStyle={{ padding: '14px 16px', border: '1px solid #cbd5e1', borderRadius: 11, fontSize: 16, color: '#0f172a', fontFamily: 'inherit' }} />
              {/* A base do IBGE não respondeu: sem ela não há UF para resolver, então o campo
                  volta. Seguir sem estado seria gravar meio endereço e chamar de sucesso. */}
              {cidadesCarregadas === 0 && (
                <input type="text" autoComplete="address-level1" placeholder="UF (ex.: BA)" maxLength={2}
                  value={form.uf} onChange={e => setForm({ ...form, uf: e.target.value.toUpperCase().replace(/[^A-Z]/g, '') })}
                  style={{ width: '100%', padding: '14px 16px', border: '1px solid #cbd5e1', borderRadius: 11, fontSize: 16, marginBottom: 10, boxSizing: 'border-box', color: '#0f172a', fontFamily: 'inherit' }} />
              )}
              {erro && (
                <div style={{ background: '#fef2f2', border: '1px solid #fecaca', color: '#991b1b', borderRadius: 9, padding: '10px 12px', fontSize: 13, marginBottom: 10 }}>{erro}</div>
              )}
              <button type="submit" disabled={enviando}
                style={{ width: '100%', padding: '16px', background: enviando ? '#94a3b8' : AZUL, color: '#fff', border: 'none', borderRadius: 12, fontWeight: 800, fontSize: 16.5, cursor: enviando ? 'default' : 'pointer', fontFamily: 'inherit' }}>
                {enviando ? 'Inscrevendo…' : 'Quero participar'}
              </button>
              <p style={{ fontSize: 11.5, color: '#94a3b8', lineHeight: 1.5, margin: '12px 0 0', textAlign: 'center' }}>
                Ao se inscrever você concorda em receber comunicações sobre a aula. Seus dados não são compartilhados.
              </p>
            </form>
          )}
        </div>
      </div>

      {/* ── CTA FIXO ──────────────────────────────────────────────────────────
          Some quando o formulário está à vista (não competir com ele) e quando a inscrição
          já aconteceu (`pronto`) — depois de inscrito, o botão que importa é o do grupo do
          WhatsApp. O rótulo é DIFERENTE do botão do formulário de propósito: assim
          `lp_aula_funil` consegue separar quem clicou por aqui de quem clicou lá embaixo,
          em vez de somar os dois num número que não distingue os caminhos. */}
      {!pronto && !formVisivel && (
        <div style={{ position: 'fixed', left: 0, right: 0, bottom: 0, zIndex: 1000,
          padding: '12px 16px calc(12px + env(safe-area-inset-bottom))',
          background: 'rgba(9,20,38,0.94)', backdropFilter: 'blur(8px)',
          borderTop: '1px solid rgba(255,255,255,0.12)' }}>
          <button type="button" onClick={irParaOForm}
            style={{ display: 'block', width: '100%', maxWidth: 440, margin: '0 auto', padding: '15px',
              background: AZUL, color: '#fff', border: 'none', borderRadius: 12,
              fontWeight: 800, fontSize: 16, cursor: 'pointer', fontFamily: 'inherit' }}>
            Garantir minha vaga · é gratuito
          </button>
        </div>
      )}

      {/* ── COMO VAI FUNCIONAR ────────────────────────────────────────────────
          A numeração aqui é informação, não enfeite: a aula acontece nesta ordem. */}
      <div style={{ maxWidth: 820, margin: '64px auto 0', padding: '0 22px' }}>
        <div style={{ textAlign: 'center', marginBottom: 30 }}>
          <div style={{ fontSize: 11.5, fontWeight: 700, color: cor, textTransform: 'uppercase', letterSpacing: 1.6, marginBottom: 10 }}>Como vai funcionar</div>
          <h2 style={{ fontSize: 'clamp(23px,3.4vw,31px)', fontWeight: 800, margin: 0, color: '#fff', letterSpacing: '-0.02em' }}>
            Sem slide. Com a plataforma aberta.
          </h2>
        </div>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(250px, 1fr))', gap: 18 }}>
          {PASSOS.map((p, i) => (
            <div key={p.t} style={{ background: 'rgba(255,255,255,0.04)', border: '1px solid rgba(255,255,255,0.09)', borderRadius: 14, padding: '22px 20px' }}>
              <div style={{ fontSize: 12, fontWeight: 700, color: cor, marginBottom: 10, letterSpacing: 1 }}>
                {String(i + 1).padStart(2, '0')}
              </div>
              <div style={{ fontSize: 16.5, fontWeight: 700, color: '#fff', marginBottom: 7, lineHeight: 1.3 }}>{p.t}</div>
              <div style={{ fontSize: 14, color: '#A7B9CE', lineHeight: 1.6 }}>{p.d}</div>
            </div>
          ))}
        </div>
      </div>

      {/* ── COMO VOCÊ PAGA (20/09) ────────────────────────────────────────────
          Cartões de FATO, não de rebate: nenhum abre admitindo um medo do leitor. Fica logo
          depois de "como vai funcionar" (a pessoa já entendeu a mecânica do desconto) e ANTES
          da qualificação — é o segundo motivo pra continuar lendo, não só "vale menos", mas
          também "cabe no meu bolso hoje". */}
      <div style={{ maxWidth: 900, margin: '58px auto 0', padding: '0 22px' }}>
        <div style={{ textAlign: 'center', marginBottom: 30 }}>
          <div style={{ fontSize: 11.5, fontWeight: 700, color: cor, textTransform: 'uppercase', letterSpacing: 1.6, marginBottom: 10 }}>Como você paga</div>
          <h2 style={{ fontSize: 'clamp(23px,3.4vw,31px)', fontWeight: 800, margin: 0, color: '#fff', letterSpacing: '-0.02em' }}>
            Depende do leilão — no dia eu mostro qual encaixa
          </h2>
        </div>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(250px, 1fr))', gap: 18 }}>
          {FORMAS_PAGAMENTO.map((f) => (
            <div key={f.t} style={{ background: 'rgba(255,255,255,0.04)', border: '1px solid rgba(255,255,255,0.09)', borderRadius: 14, padding: '22px 20px' }}>
              <div style={{ fontSize: 16.5, fontWeight: 700, color: '#fff', marginBottom: 7, lineHeight: 1.3 }}>{f.t}</div>
              <div style={{ fontSize: 14, color: '#A7B9CE', lineHeight: 1.6 }}>{f.d}</div>
            </div>
          ))}
        </div>
      </div>

      {/* ── QUALIFICAÇÃO (05/09) ─────────────────────────────────────────────
          "Isso é pra você se" + "o que você não vai ver": ajuda quem está rolando a página
          (ainda não decidiu) a se reconhecer na promessa — e reduz no-show de quem se
          inscreveria sem ser bem o público. Fica DEPOIS de "como vai funcionar" porque só
          faz sentido qualificar depois que a pessoa já sabe do que se trata. */}
      <div style={{ maxWidth: 900, margin: '58px auto 0', padding: '0 22px' }}>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(320px, 1fr))', gap: 18 }}>
          <div style={{ background: 'rgba(255,255,255,0.04)', border: '1px solid rgba(255,255,255,0.09)', borderRadius: 14, padding: '24px 22px' }}>
            <div style={{ fontSize: 11.5, fontWeight: 700, color: '#4ADE80', textTransform: 'uppercase', letterSpacing: 1.4, marginBottom: 14 }}>
              Isso é pra você se
            </div>
            {QUALIFICA.map((q, i) => (
              <div key={i} style={{ display: 'flex', gap: 10, marginBottom: i < QUALIFICA.length - 1 ? 12 : 0 }}>
                <span style={{ color: '#4ADE80', fontWeight: 800, flexShrink: 0 }}>✓</span>
                <span style={{ fontSize: 14, color: '#D9E3F0', lineHeight: 1.55 }}>{q}</span>
              </div>
            ))}
          </div>
          <div style={{ background: 'rgba(255,255,255,0.04)', border: '1px solid rgba(255,255,255,0.09)', borderRadius: 14, padding: '24px 22px' }}>
            <div style={{ fontSize: 11.5, fontWeight: 700, color: '#F87171', textTransform: 'uppercase', letterSpacing: 1.4, marginBottom: 14 }}>
              O que você não vai ver nessa aula
            </div>
            {NAO_VAI_VER.map((n, i) => (
              <div key={i} style={{ display: 'flex', gap: 10, marginBottom: i < NAO_VAI_VER.length - 1 ? 12 : 0 }}>
                <span style={{ color: '#F87171', fontWeight: 800, flexShrink: 0 }}>×</span>
                <span style={{ fontSize: 14, color: '#D9E3F0', lineHeight: 1.55 }}>{n}</span>
              </div>
            ))}
          </div>
        </div>
      </div>

      {/* ── PROVAS REAIS (05/09) ──────────────────────────────────────────────
          `evento.depoimentos` — mesmo princípio de `imagens`: array vazio, seção some. Casos
          reais, citados como o cliente escreveu (sem inventar número). Um caso "Em andamento"
          é rotulado como projeção, não como resultado fechado — dizer que já virou lucro
          antes da revenda acontecer seria a forma nº 10 (medir uma coisa, reportar outra). */}
      {Array.isArray(evento.depoimentos) && evento.depoimentos.length > 0 && (
        <div style={{ maxWidth: 820, margin: '58px auto 0', padding: '0 22px' }}>
          <div style={{ textAlign: 'center', marginBottom: 28 }}>
            <div style={{ fontSize: 11.5, fontWeight: 700, color: cor, textTransform: 'uppercase', letterSpacing: 1.6, marginBottom: 10 }}>Provas reais</div>
            <h2 style={{ fontSize: 'clamp(23px,3.4vw,31px)', fontWeight: 800, margin: 0, color: '#fff', letterSpacing: '-0.02em' }}>
              Direto de quem já está usando
            </h2>
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(280px, 1fr))', gap: 18 }}>
            {evento.depoimentos.map((d, i) => (
              <div key={i} style={{ background: 'rgba(255,255,255,0.04)', border: '1px solid rgba(255,255,255,0.09)', borderRadius: 14, padding: '22px 20px' }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: 12, gap: 10 }}>
                  <div>
                    <div style={{ fontSize: 15.5, fontWeight: 700, color: '#fff' }}>{d.nome}</div>
                    {d.local && <div style={{ fontSize: 12.5, color: '#8FA5BE' }}>{d.local}</div>}
                  </div>
                  {d.tag && (
                    <span style={{ fontSize: 10.5, fontWeight: 700, color: cor, border: `1px solid ${cor}55`, background: `${cor}1A`, borderRadius: 20, padding: '4px 10px', whiteSpace: 'nowrap', textTransform: 'uppercase', letterSpacing: 0.6 }}>
                      {d.tag}
                    </span>
                  )}
                </div>
                {d.resultado && (
                  <div style={{ fontSize: 14, color: '#fff', fontWeight: 600, lineHeight: 1.6, marginBottom: 10 }}>{d.resultado}</div>
                )}
                {d.texto && (
                  <p style={{ fontSize: 13.5, color: '#A7B9CE', lineHeight: 1.65, margin: 0, fontStyle: 'italic' }}>“{d.texto}”</p>
                )}
              </div>
            ))}
          </div>
        </div>
      )}

      {/* ── TELAS DO SISTEMA ──────────────────────────────────────────────────
          Só aparece quando há imagens cadastradas. Uma seção "veja a plataforma" com
          espaços vazios seria pior que não ter seção nenhuma. */}
      {Array.isArray(evento.imagens) && evento.imagens.length > 0 && (
        <div style={{ maxWidth: 1000, margin: '64px auto 0', padding: '0 22px' }}>
          <div style={{ textAlign: 'center', marginBottom: 28 }}>
            <div style={{ fontSize: 11.5, fontWeight: 700, color: cor, textTransform: 'uppercase', letterSpacing: 1.6, marginBottom: 10 }}>A plataforma</div>
            <h2 style={{ fontSize: 'clamp(23px,3.4vw,31px)', fontWeight: 800, margin: 0, color: '#fff', letterSpacing: '-0.02em' }}>
              É isto que você vai ver funcionando
            </h2>
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(290px, 1fr))', gap: 18 }}>
            {evento.imagens.map((img, i) => (
              <figure key={i} style={{ margin: 0, background: 'rgba(255,255,255,0.04)', border: '1px solid rgba(255,255,255,0.09)', borderRadius: 14, overflow: 'hidden' }}>
                {/* A proporção fica no WRAPPER, não no <img>: o Safari usa a proporção do
                    ARQUIVO quando aspect-ratio está na própria imagem, e a tela do sistema
                    sairia deformada justamente no iPhone, que é onde o público vai abrir. */}
                <div style={{ position: 'relative', width: '100%', aspectRatio: '16/10', overflow: 'hidden' }}>
                  <img src={img.url} alt={img.legenda || ''} loading="lazy"
                    style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', objectFit: 'cover', display: 'block' }} />
                </div>
                {img.legenda && (
                  <figcaption style={{ fontSize: 13.5, color: '#A7B9CE', padding: '13px 16px', lineHeight: 1.5 }}>{img.legenda}</figcaption>
                )}
              </figure>
            ))}
          </div>
        </div>
      )}

      {/* ── O QUE MAIS ────────────────────────────────────────────────────────── */}
      {evento.descricao && (
        <div style={{ maxWidth: 660, margin: '58px auto 0', padding: '0 22px' }}>
          <div style={{ fontSize: 11.5, fontWeight: 700, color: cor, textTransform: 'uppercase', letterSpacing: 1.6, marginBottom: 14, textAlign: 'center' }}>
            No detalhe
          </div>
          <div style={{ fontSize: 16, lineHeight: 1.85, color: '#C9D6E6', whiteSpace: 'pre-line' }}>
            {evento.descricao}
          </div>
        </div>
      )}

      {/* ── QUEM APRESENTA ─────────────────────────────────────────────────────
          Cartão, e não texto solto no fundo escuro: este bloco responde "por que eu
          deveria ouvir esse cara?", e é a única parte da página em que a resposta é a
          PESSOA. Solto, ele lia como rodapé.

          Foto à esquerda e texto à direita no desktop; empilhado no celular, onde a
          maioria vai abrir. A faixa de números fecha o bloco porque credencial aqui não
          é adjetivo — é o acervo que ele vai abrir ao vivo dali a poucos dias. */}
      {evento.apresentador && (
        <div style={{ maxWidth: 760, margin: '64px auto 0', padding: '0 22px' }}>
          <div style={{ fontSize: 11.5, fontWeight: 700, color: cor, textTransform: 'uppercase', letterSpacing: 1.6, marginBottom: 14, textAlign: 'center' }}>
            Quem apresenta
          </div>
          <div style={{ background: 'rgba(255,255,255,0.045)', border: '1px solid rgba(255,255,255,0.10)', borderRadius: 18, padding: '28px 26px' }}>
            <div style={{ display: 'flex', gap: 22, alignItems: 'flex-start', flexWrap: 'wrap' }}>
              {evento.apresentador_foto && (
                <img src={evento.apresentador_foto} alt={evento.apresentador}
                  style={{ width: 104, height: 104, borderRadius: 16, objectFit: 'cover', flexShrink: 0, border: `2px solid ${cor}55` }} />
              )}
              <div style={{ flex: '1 1 300px', minWidth: 0 }}>
                <div style={{ fontSize: 22, fontWeight: 800, color: '#fff', letterSpacing: '-0.01em' }}>{evento.apresentador}</div>
                {evento.apresentador_cargo && (
                  <div style={{ fontSize: 13, fontWeight: 700, color: LATAO, marginTop: 3, marginBottom: 12 }}>
                    {evento.apresentador_cargo}
                  </div>
                )}
                {evento.apresentador_bio && (
                  <p style={{ fontSize: 15, color: '#C9D6E6', lineHeight: 1.75, margin: 0, whiteSpace: 'pre-line' }}>
                    {evento.apresentador_bio}
                  </p>
                )}
                {/* DESTAQUES (05/09) — bullets curtos ao lado da bio em prosa. Números do
                    próprio apresentador (não do acervo da plataforma — esse é o bloco
                    `numeros` logo abaixo), por isso vêm de `apresentador_destaques` e não
                    são calculados: são o histórico dele, ele quem informa.
                    RÓTULO ADICIONADO (05/09, achado do dono testando): sem título, os bullets
                    liam como continuação da bio e passavam despercebidos — mesmo problema de
                    achar que "sem erro" é "sem problema". Rótulo no mesmo padrão das outras
                    seções (COMO VAI FUNCIONAR, PROVAS REAIS) resolve. */}
                {Array.isArray(evento.apresentador_destaques) && evento.apresentador_destaques.length > 0 && (
                  <div style={{ marginTop: 20, paddingTop: 18, borderTop: '1px solid rgba(255,255,255,0.10)' }}>
                    <div style={{ fontSize: 11.5, fontWeight: 700, color: cor, textTransform: 'uppercase', letterSpacing: 1.6, marginBottom: 12 }}>
                      Em números
                    </div>
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 9 }}>
                      {evento.apresentador_destaques.map((d, i) => (
                        <div key={i} style={{ display: 'flex', gap: 9 }}>
                          <span style={{ color: LATAO, fontWeight: 800, flexShrink: 0 }}>→</span>
                          <span style={{ fontSize: 14, color: '#D9E3F0', lineHeight: 1.55 }}>{d}</span>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            </div>

            {numeros && (
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(140px, 1fr))', gap: 14, marginTop: 24, paddingTop: 22, borderTop: '1px solid rgba(255,255,255,0.10)' }}>
                {/* "leiloeiros acompanhados" SAIU em 27/08, por decisão do dono: contagem de
                    FONTES é a única métrica aqui em que o número maior vence, e agregador que
                    só lista sempre vai ter mais. Exibir 30 ao lado dos "900+" que o concorrente
                    anuncia convida a comparação errada — como se o produto fosse quantidade de
                    fontes, e não o que se sabe sobre cada imóvel. No lugar entra o lote com
                    desconto real, que só quem cruza avaliação × lance consegue produzir. */}
                {[
                  { v: Number(numeros.lotes).toLocaleString('pt-BR'), l: 'lotes em leilão monitorados agora' },
                  { v: Number(numeros.com_desconto ?? 0).toLocaleString('pt-BR'), l: 'com 50% ou mais de desconto' },
                  { v: Number(numeros.cidades).toLocaleString('pt-BR'), l: 'cidades brasileiras com acervo' },
                ].filter(n => n.v && n.v !== '0').map(n => (
                  <div key={n.l}>
                    <div style={{ fontSize: 25, fontWeight: 800, color: '#fff', letterSpacing: '-0.02em' }}>{n.v}</div>
                    <div style={{ fontSize: 12.5, color: '#8FA5BE', lineHeight: 1.45, marginTop: 2 }}>{n.l}</div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* ── CHAMADA FINAL ────────────────────────────────────────────────────── */}
      {!pronto && (
        <div style={{ maxWidth: 560, margin: '62px auto 0', padding: '0 22px 70px', textAlign: 'center' }}>
          <button type="button" onClick={() => window.scrollTo({ top: 0, behavior: 'smooth' })}
            style={{ padding: '16px 34px', background: cor, color: NAVY, border: 'none', borderRadius: 12, fontWeight: 800, fontSize: 16, cursor: 'pointer', fontFamily: 'inherit' }}>
            Garantir minha vaga
          </button>
          <div style={{ fontSize: 13, color: '#8FA4BF', marginTop: 14 }}>
            {/* 20/09: evento único (ex.: o lançamento de 15/11) mostra a DATA, não um genérico
                "vaga gratuita" — "Toda quarta" só faz sentido pra recorrência semanal mesmo. */}
            {evento.recorrencia === 'semanal' ? 'Toda quarta, às 19h.' : `${quando} · vaga gratuita.`}
          </div>
        </div>
      )}
    </div>
  );
}
