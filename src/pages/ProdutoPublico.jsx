import React, { useEffect, useState } from 'react';
import { cartaoCursoParcelado } from '../utils/taxaHonorario';
import { useParams, useNavigate, useSearchParams, useLocation } from 'react-router-dom';
import { supabase } from '../utils/supabase';
import { useCaptcha } from '../hooks/useCaptcha.jsx'; // #234: sem captchaToken o Supabase recusa login/cadastro
import { AZUL, NAVY, LATAO, VERDE, corDoProduto, corSuave } from '../utils/marca';
import { useAuth } from '../contexts/AuthContext';
import { driveImage } from '../utils/driveUrl';
import { apiCall } from '../utils/apiCall';
import { mpDesligado } from '../utils/gatewayPrincipal';
import { salvarRef, lerRef, limparRef } from '../utils/ref';
import { termoDoProduto, versaoTermoProduto } from '../utils/termos';
import { senhaForte, requisitosSenha } from '../lib/senha.js';
import { validarNome, normalizarNome } from '../lib/nome.js';
import PagamentoServico from '../components/PagamentoServico';
import { HeroVendaCurso, ConteudoVendaCurso } from '../components/VendaCurso';
import { VITRINE, conteudoVenda } from '../utils/vitrineCurso';
import DadosNotaFiscal from '../components/DadosNotaFiscal';
import { trackProdutoVisualizado, trackCheckoutIniciado, trackPlanContratado } from '../utils/gtag';
import { atribuicaoParaCompra } from '../utils/marketing';
import CheckoutRapido from '../components/CheckoutRapido';
import ImagemInteira from '../components/ImagemInteira';
import LinksVendaParceiro from '../components/LinksVendaParceiro';
import { pedirComprovanteEmail, esquecerComprovanteEmail } from '../lib/comprovanteEmail.jsx';

export default function ProdutoPublico({ tipo }) {
  const captcha = useCaptcha();
  const { id } = useParams();
  const nav = useNavigate();
  const [params] = useSearchParams();
  const location = useLocation();
  const ref = params.get('ref') || '';
  // CONDIÇÃO DE CAMPANHA (11/12, dono): o link da campanha leva `?oferta=<código>`. Guardado por produto para
  // sobreviver ao cadastro/login no meio do caminho. Quem confere e cobra é o servidor; sem código = preço cheio.
  const chaveOferta = `bp_oferta_${tipo}_${id}`;
  const ofertaUrl = (params.get('oferta') || '').trim().toUpperCase();
  const oferta = (() => {
    try {
      if (ofertaUrl) { localStorage.setItem(chaveOferta, ofertaUrl); return ofertaUrl; }
      return localStorage.getItem(chaveOferta) || '';
    } catch { return ofertaUrl; } // armazenamento bloqueado: vale só o da URL
  })();
  // CANAL PRÓPRIO (13/12, dono): a venda que chega pelo Google Shopping é estruturação própria do BidPro e não
  // pertence a parceiro nenhum. O anúncio traz `?canal=google_shopping`; o servidor (comprar_produto_iniciar,
  // regra comissao.canal_proprio) é quem ignora indicação e vínculo. Aqui só (a) não mandamos ref nenhum e
  // (b) o clique vale como último toque, então a indicação guardada no navegador é descartada.
  // ÚLTIMO CLIQUE VENCE (13/12, bug bounty): o canal guardado valia PARA SEMPRE — quem um dia clicou no anúncio e
  // depois chegou pelo link de um parceiro (?ref=) comprava sem o parceiro receber. Agora: `?ref=` na URL atual
  // apaga o canal guardado, e o canal guardado vence em 7 dias (só serve para atravessar cadastro/login).
  const chaveCanal = `bp_canal_${tipo}_${id}`;
  const canalUrl = (params.get('canal') || '').trim().toLowerCase();
  const CANAL_VALIDADE_MS = 7 * 86400e3;
  const canal = (() => {
    try {
      if (canalUrl) { localStorage.setItem(chaveCanal, JSON.stringify({ c: canalUrl, em: Date.now() })); return canalUrl; }
      if (ref) { localStorage.removeItem(chaveCanal); return ''; }
      const salvo = localStorage.getItem(chaveCanal);
      if (!salvo) return '';
      let g = null;
      try { g = JSON.parse(salvo); } catch { g = null; } // formato antigo (texto puro, sem data): tratado como vencido
      if (g?.c && Number(g.em) > 0 && Date.now() - Number(g.em) < CANAL_VALIDADE_MS) return String(g.c);
      localStorage.removeItem(chaveCanal);
      return '';
    } catch { return canalUrl; } // armazenamento bloqueado: vale só o da URL
  })();
  const extraOferta = [...(oferta ? [{ oferta_campanha: oferta }] : []), ...(canal ? [{ canal }] : [])];
  // CHECKOUT RÁPIDO (13/12, dono): quem chega pelo link de campanha (`?oferta=`) já passou pela página de
  // vendas — vê só a tela de pagamento. A marca na sessão atravessa o login ("Já tenho conta"); o link sem
  // oferta (preço cheio) segue com a página completa.
  const chaveRapido = `bp_rapido_${tipo}_${id}`;
  const [rapidoBonus, setRapidoBonus] = useState(false);   // bônus com cartão do MP barrado → paga pela tela do Asaas
  // CHECKOUT DIRETO (22/12, dono): o parceiro tem dois links. `?checkout=1` abre no pagamento (marca '2');
  // `?ref=` sozinho, ou clique vindo da Área de Membros (state.pagina), é a página de venda e apaga a marca — o login
  // devolve sem `ref`, então quem estava no checkout volta para ele.
  const checkoutUrl = params.get('checkout') === '1';
  // Código TURMA-…: é a oferta da página de venda (29/12, dono), então o link abre a página, não o pagamento.
  const ofertaNaPagina = ofertaUrl.startsWith('TURMA-');
  const querPagina = !checkoutUrl && (!ofertaUrl || ofertaNaPagina) && (ofertaNaPagina || !!ref || !!location.state?.pagina);
  const lerModo = () => {
    const daUrl = checkoutUrl ? '2' : ofertaUrl && !ofertaNaPagina ? '1' : '';
    try {
      if (daUrl) { sessionStorage.setItem(chaveRapido, daUrl); return daUrl; }
      if (querPagina) { sessionStorage.removeItem(chaveRapido); return ''; }
      return sessionStorage.getItem(chaveRapido) || '';
    } catch { return daUrl; }
  };
  const [modoTela, setModoTela] = useState(lerModo);
  const modoRapido = !!modoTela;
  const setModoRapido = (v) => setModoTela(v ? '1' : '');
  // Outro link colado na MESMA aba só troca o hash: a tela não remonta, então o modo é relido aqui.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { setModoTela(lerModo()); }, [tipo, id, checkoutUrl, ofertaUrl, querPagina]);
  const refDaCompra = () => (canal ? '' : (ref || lerRef()));
  const { user, role, effectiveUserId, nome: nomePerfil } = useAuth();
  const [produto, setProduto] = useState(null);
  const [erroLeitura, setErroLeitura] = useState(false);
  const [upsell, setUpsell] = useState([]);
  const [bumps, setBumps] = useState([]);        // ofertas configuradas, já com preço
  const [aceitos, setAceitos] = useState([]);    // o que o cliente foi aceitando

  const [aulas, setAulas] = useState([]);
  const [loading, setLoading] = useState(true);
  const [comprouAvulso, setComprouAvulso] = useState(false);
  const [comprando, setComprando] = useState(false);
  const [aguardando, setAguardando] = useState(false);
  const [erroCompra, setErroCompra] = useState('');
  // Checkout com escolha de meio (05/12, PPA7D): só para curso com `cartao_parcelas` no cadastro.
  const [meio, setMeio] = useState(() => (['cartao', 'pix'].includes(params.get('meio')) ? params.get('meio') : 'boleto')); // LP manda ?meio=cartao
  const [escolheuMeio, setEscolheuMeio] = useState(() => !!params.get('meio')); // escolha explícita segue para a tela de pagamento
  const [boleto, setBoleto] = useState(null);           // { linha, url, vencimento } — exibido nesta tela
  const [linhaCopiada, setLinhaCopiada] = useState(false);
  const [aceitouTermo, setAceitouTermo] = useState(false); // termo próprio de curso/ebook
  const [nfPerfil, setNfPerfil] = useState(null); // dados da nota fiscal do comprador logado (visão mascarada)
  // Cadastro inline (11/09, pedido do dono): visitante compra sem sair desta tela — antes
  // era redirecionado para /login e precisava voltar e clicar em Comprar de novo. Usa o
  // MESMO endpoint que o checkout de plano grátis já usa (/api/criar-conta-checkout, conta
  // JÁ confirmada via Admin API) — sem isso, signUp normal exige confirmar e-mail antes de
  // logar, e a compra ficaria travada esperando um clique que pode nunca vir.
  const [suNome, setSuNome] = useState('');
  const [suEmail, setSuEmail] = useState('');
  const [suSenha, setSuSenha] = useState('');
  const [suLgpd, setSuLgpd] = useState(false);
  const [suErro, setSuErro] = useState('');
  const [suLoading, setSuLoading] = useState(false);
  // Preço e janela de oferta vêm do SERVIDOR (produto_preco_vigente). A tela nunca decide
  // preço: se o relógio do visitante estiver adiantado, ou alguém editar o payload, quem
  // manda continua sendo a RPC que cobra.
  const [vigente, setVigente] = useState(null);
  const [downsell, setDownsell] = useState(null);
  const [mostrarDownsell, setMostrarDownsell] = useState(false);
  const [agora, setAgora] = useState(() => Date.now());
  // Bônus com cartão salvo (12/09): ebook/curso com `requer_cartao_bonus` cobra na hora (preço
  // promocional) e agenda a conversão em assinatura real quando o bônus vencer — ver
  // api/mp-checkout.js (proposito='produto_bonus') e api/ativar-assinatura-bonus-cron.js.
  const [mostrarPagamentoBonus, setMostrarPagamentoBonus] = useState(false);
  // Ligado por padrão (é o caminho que o bônus foi desenhado para incentivar), mas a pessoa
  // pode desmarcar e levar só o produto — ver o bloco `requer_cartao_bonus` mais abaixo.
  const [cienteRenovacao, setCienteRenovacao] = useState(true);
  const [precoTop2Cheio, setPrecoTop2Cheio] = useState(null);

  // Dados da nota fiscal do comprador logado (07/11). Falha de leitura deixa null: a tela não trava a compra por isso.
  useEffect(() => {
    if (!user?.id) { setNfPerfil(null); return undefined; }
    let vivo = true;
    apiCall('/api/dados-nota-fiscal?perfil=1')
      .then(async (r) => { const j = await r.json().catch(() => ({})); if (vivo) setNfPerfil(r.ok ? j.nf || null : null); if (!r.ok) console.warn('[ProdutoPublico] dados da nota', r.status); })
      .catch((e) => console.warn('[ProdutoPublico] dados da nota', e?.message));
    return () => { vivo = false; };
  }, [user?.id]);

  // Persiste código de referência do consultor
  useEffect(() => {
    if (canal) { limparRef(); return; } // canal próprio: último toque é do BidPro
    if (ref) salvarRef(ref); // persiste com janela de 30 dias
  }, [ref, canal]);

  // ViewContent/view_item (12/09, auditoria de rastreamento): esta página de venda não tinha
  // NENHUM evento de funil — só o page_view genérico. Dispara uma vez por produto carregado,
  // mesmo que `precoBase` (que depende de `vigente`, ainda em outra chamada) só resolva depois;
  // melhor um ViewContent com valor 0 momentâneo do que nenhum ViewContent.
  useEffect(() => {
    if (!produto?.id) return;
    trackProdutoVisualizado(String(produto.id), tipo, Number(vigente?.preco ?? produto.preco) || 0, produto.titulo);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [produto?.id]);

  // Preço cheio do Investidor Pro, só para exibir o aviso de renovação do bônus (nunca para
  // cobrar — quem cobra é sempre o servidor). Vem do banco, não hardcoded.
  useEffect(() => {
    if (!produto?.requer_cartao_bonus && !produto?.concede_plano) return;   // concede_plano: diferença do assinante (05/12)
    supabase.from('planos_config').select('preco').eq('plano_key', 'top2').single()
      .then(({ data }) => { if (data?.preco) setPrecoTop2Cheio(Number(data.preco)); });
  }, [produto?.requer_cartao_bonus, produto?.concede_plano]);

  // Verifica compra avulsa para produtos pagos
  useEffect(() => {
    if (!user || !id || !produto || Number(produto.preco || 0) === 0) return;
    // Posse é de quem se está VENDO (modo suporte mostra a compra do cliente, não a do admin).
    supabase.from('compras_produtos')
      .select('id').eq('user_id', effectiveUserId || user.id).eq('produto_tipo', tipo).eq('produto_id', id).eq('status', 'ativo')
      .then(({ data }) => { if (data?.length > 0) setComprouAvulso(true); });
  }, [user, effectiveUserId, id, produto, tipo]);

  // Enquanto aguarda o pagamento (aba do Asaas aberta), faz polling da compra → libera sozinho.
  useEffect(() => {
    if (!aguardando || !user || !id) return;
    const t = setInterval(async () => {
      const { data } = await supabase.from('compras_produtos')
        .select('id').eq('user_id', effectiveUserId || user.id).eq('produto_tipo', tipo).eq('produto_id', id).eq('status', 'ativo').limit(1);
      if (data?.length) {
        // Purchase/purchase (12/09): só AQUI, no polling que detecta a compra ACABADA DE
        // CONCLUIR — nunca no check de posse pré-existente (useEffect acima, que só lê se o
        // cliente já tinha o produto antes de abrir esta tela) nem no branch `jaTem` de
        // `comprar()` (que também significa "já tinha", não "comprou agora").
        // event_id determinístico p/ DEDUP com o servidor (Meta CAPI) — MESMO formato do
        // backend (api/_meta-capi.js → purchaseEventId, base=`${tipo}_${id}` no webhook de
        // produto): pur_<userId>_<tipo>_<id>_<YYYYMMDD UTC>. `effectiveUserId` porque é quem
        // a compra é PARA (modo suporte compra em nome do cliente, não do admin).
        const uidCompra = effectiveUserId || user?.id;
        const diaCompra = new Date().toISOString().slice(0, 10).replace(/-/g, '');
        const eventID = uidCompra ? `pur_${uidCompra}_${tipo}_${id}_${diaCompra}` : undefined;
        trackPlanContratado(produto?.titulo || `${tipo} ${id}`, precoBase, eventID, { email: user?.email, nome: nomePerfil || user?.user_metadata?.nome });
        setComprouAvulso(true); setAguardando(false);
      }
    }, 5000);
    return () => clearInterval(t);
  }, [aguardando, user, id, tipo]);

  // Compra AVULSA (com o parceiro do ?ref): tenta Mercado Pago primeiro (Checkout Pro),
  // com fallback ao Asaas — mesma preferência de gateway do checkout de assinatura.
  // `override` (11/09): quando a conta acabou de ser criada nesta mesma tela, o contexto
  // `user` do useAuth() ainda não re-renderizou (o onAuthStateChange é assíncrono) — esperar
  // por ele aqui criaria uma corrida onde o clique em "Criar conta e comprar" às vezes compra
  // e às vezes não. `apiCall` já busca a sessão nova com `getSession()` a cada chamada, então
  // basta que o `signInWithPassword` tenha resolvido ANTES desta função ser chamada; os dados
  // de nome/e-mail vêm por parâmetro em vez de depender do closure do contexto.
  // 13/12 (dono): "todo pagamento deve seguir esse layout, sem redirecionar a páginas externas". Comprar abre a
  // tela de pagamento do próprio BidPro (CheckoutRapido: cartão digitado aqui ou boleto, cobrados no Asaas pelo
  // servidor). Antes daqui saía para o Checkout Pro do Mercado Pago ou para a fatura do Asaas, em outra aba.
  // `override` vinha do cadastro inline; a sessão já está aberta quando ele chama, então não muda nada aqui.
  // eslint-disable-next-line no-unused-vars
  async function comprar(override) {
    setErroCompra('');
    setModoRapido(true);
    window.scrollTo(0, 0);
  }

  // Registra o ACEITE do termo de curso/ebook (com IP no servidor + hash por trigger)
  // ANTES de abrir o pagamento — antes desta correção, compra de produto digital não
  // deixava nenhum registro de aceite. Best-effort: não bloqueia a compra.
  function registrarAceite() {
        apiCall('/api/registrar-aceite', {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            produto_ref: `${tipo}_${id}`,
            valor: precoBase,
            user_agent: navigator.userAgent,
            termos_versao: versaoTermoProduto(`${tipo}_${id}`),
          }),
        }).catch((e) => console.error('[produto] registrar aceite:', e?.message || e));
  }

  // Fallback Asaas pro bônus (18/09, pedido do dono): recusa REAL de cartão no cartão
  // embutido do bônus (requer_cartao_bonus) não tinha plano B — era o único fluxo de
  // pagamento ainda sem fallback (ver HANDOFF, pendência #1). Reusa criar_cobranca_avulsa,
  // a MESMA ação que a compra avulsa comum já usa logo acima (preço/elegibilidade sempre do
  // servidor via comprar_produto_iniciar — nunca do valor promocional que a tela mostra).
  // Fora do escopo: o "cartão salvo pra renovar sozinho" é recurso específico do fluxo MP
  // com cartão embutido — pelo Asaas o cliente recebe o produto + bônus normalmente, só não
  // ganha a renovação automática; pode assinar na mão quando o bônus vencer, como qualquer
  // outro cliente que comprou avulso.
  async function pagarBonusAsaas() {
    if (!user?.email) return;
    setErroCompra('');
    setMostrarPagamentoBonus(false);
    setRapidoBonus(true);
    setModoRapido(true);
    window.scrollTo(0, 0);
  }

  // Cadastro inline (11/09): cria a conta JÁ CONFIRMADA (mesmo endpoint do checkout de plano
  // grátis), loga e segue direto para `comprar()` — sem a volta ao /login que existia antes.
  async function criarContaEComprar() {
    setSuErro('');
    const nomeNorm = normalizarNome(suNome);
    const emailNorm = String(suEmail || '').trim().toLowerCase();
    const vNome = validarNome(nomeNorm);
    if (!vNome.ok) { setSuErro(vNome.erro); return; }
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(emailNorm)) { setSuErro('E-mail inválido.'); return; }
    if (!senhaForte(suSenha)) { setSuErro('A senha deve ter ao menos 8 caracteres, com maiúscula, minúscula, número e caractere especial.'); return; }
    if (!suLgpd) { setSuErro('Aceite os termos e a política de privacidade para continuar.'); return; }
    if (isPago && !aceitouTermo) { setSuErro('Marque o aceite do termo de contratação para continuar.'); return; }
    setSuLoading(true);
    try {
      const refCod = refDaCompra();
      const comprovante = await pedirComprovanteEmail(emailNorm); // 19/10 (#251): prova de posse do e-mail
      if (!comprovante) return;
      const r = await apiCall('/api/criar-conta-checkout', {
        method: 'POST',
        body: JSON.stringify({ nome: nomeNorm, email: emailNorm, senha: suSenha, ref_codigo: refCod || undefined, comprovante_email: comprovante }),
      });
      const j = await r.json().catch(() => ({}));
      if (j?.codigo_necessario) esquecerComprovanteEmail(emailNorm);
      if (!r.ok || j?.error) throw new Error(j?.error || 'Não foi possível criar a conta.');
      const { error: eLogin } = await supabase.auth.signInWithPassword({ email: emailNorm, password: suSenha, options: await captcha.aguardarOpcoes() });
      if (eLogin) throw new Error('Conta criada, mas o login automático falhou. Use "Já tenho conta, Entrar" com a senha que você definiu.');
      if (produto?.requer_cartao_bonus) {
        // Conta criada e logada — não abre redirecionamento nenhum. O formulário de cartão
        // embutido (mesma seção do usuário já logado) aparece sozinho assim que `user` do
        // AuthContext atualizar (onAuthStateChange), no próximo render deste componente.
      } else if (isPago) {
        await comprar({ nome: nomeNorm, email: emailNorm });
      } else {
        // Produto sem preço avulso é benefício do Investidor Pro: a conta já está criada e
        // logada, falta só assinar — mesmo destino que o botão equivalente do usuário logado.
        nav(`/checkout?plano=top2${ref ? `&ref=${ref}` : ''}`);
      }
    } catch (e) {
      setSuErro(e?.message || 'Erro ao criar a conta.');
    } finally { setSuLoading(false); }
  }

  useEffect(() => {
    async function load() {
      // RASCUNHO não é público: só produtos ATIVOS abrem na página pública (o incompleto
      // fica de rascunho no painel admin, fora da loja/links).
      if (tipo === 'curso') {
        // O `error` importa AQUI mais do que em qualquer outra tela: esta é a página de
        // venda. Descartá-lo faz uma falha transitória de leitura virar "produto não
        // encontrado" — o comprador vai embora achando que o curso não existe, e não fica
        // registro nenhum de que houve uma venda perdida.
        const { data: c, error: eC } = await supabase.from('cursos_admin').select('*').eq('id', id).eq('ativo', true).single();
        if (eC && eC.code !== 'PGRST116') setErroLeitura(true);   // PGRST116 = 0 linhas: aí é "não existe" mesmo
        if (c) {
          const { data: as } = await supabase.from('aulas_admin').select('titulo, modulo, gratis, descricao').eq('curso_id', id).order('ordem');
          setAulas(as || []);
          setProduto(c);
        }
      } else {
        // Página PÚBLICA: seleciona só metadados — NUNCA arquivo_url/pdf_url (link
        // do PDF pago). O arquivo é entregue só na leitura, para quem tem acesso.
        const { data: e, error: eE } = await supabase.from('ebooks_admin')
          // As colunas da janela e do downsell PRECISAM estar aqui: a lista é explícita, e
          // coluna que não se pede volta `undefined` — a oferta simplesmente não existiria
          // para eBook, sem erro nenhum para acusar.
          .select('id, titulo, descricao, capa_url, preco, gratuito, ativo, upsell_produtos, bump_produtos, oferta_abre_em, oferta_fecha_em, oferta_preco, downsell_oferta, requer_cartao_bonus, concede_plano, concede_meses, colecao, edicao, paginas')
          .eq('id', id).eq('ativo', true).single();
        if (eE && eE.code !== 'PGRST116') setErroLeitura(true);
        setProduto(e);
      }
      setLoading(false);
    }
    load();
  }, [id, tipo]);

  // ── ORDER BUMP (26/08) ──────────────────────────────────────────────────────
  // Resolve os produtos oferecidos como "quer incluir também?". O preço com desconto é
  // calculado aqui só para EXIBIR — quem cobra é a RPC, que recalcula pelo cadastro. Se
  // esta conta e a do servidor discordarem, quem vale é a do servidor.
  useEffect(() => {
    const lista = Array.isArray(produto?.bump_produtos) ? produto.bump_produtos : [];
    if (!lista.length) { setBumps([]); return; }
    let cancelado = false;
    (async () => {
      const ids = { curso: [], ebook: [] };
      lista.forEach(it => { if (ids[it?.tipo]) ids[it.tipo].push(it.id); });
      const achados = [];
      if (ids.curso.length) {
        const { data } = await supabase.from('cursos_admin') // padrao-ok: oferta opcional — falha some com o bump, a compra principal segue
          .select('id, titulo, subtitulo, preco, cor, emoji, capa_url').in('id', ids.curso).eq('ativo', true);
        (data || []).forEach(c => achados.push({ ...c, tipo: 'curso' }));
      }
      if (ids.ebook.length) {
        const { data } = await supabase.from('ebooks_admin') // padrao-ok: oferta opcional — falha some com o bump, a compra principal segue
          .select('id, titulo, descricao, preco, capa_url').in('id', ids.ebook).eq('ativo', true);
        (data || []).forEach(e => achados.push({ ...e, tipo: 'ebook' }));
      }
      // Mantém a ORDEM do cadastro: é ela que decide o que se oferece primeiro.
      const ordenados = lista.map(cfg => {
        const achado = achados.find(a => a.id === cfg.id && a.tipo === cfg.tipo);
        if (!achado) return null;
        const pct = Math.max(0, Math.min(90, Number(cfg.desconto_pct) || 0));
        return { ...achado, desconto_pct: pct, valor_cheio: Number(achado.preco) || 0,
                 valor_com_desconto: Math.round((Number(achado.preco) || 0) * (1 - pct / 100) * 100) / 100 };
      }).filter(Boolean);
      if (!cancelado) setBumps(ordenados);
    })();
    return () => { cancelado = true; };
  }, [produto]);

  // ── VITRINE "LEVE TAMBÉM" (26/08) ─────────────────────────────────────────
  // Mesma mecânica do bump — entra na MESMA compra — mudando só a apresentação: aqui
  // aparecem TODOS de uma vez, com foto e descrição, para o cliente marcar o que quiser.
  // Não leva a outra página: mandar alguém embora no meio da compra perde as duas vendas.
  useEffect(() => {
    const lista = Array.isArray(produto?.upsell_produtos) ? produto.upsell_produtos : [];
    if (!lista.length) { setUpsell([]); return; }
    let cancelado = false;
    (async () => {
      const ids = { curso: [], ebook: [] };
      lista.forEach(it => { if (ids[it?.tipo]) ids[it.tipo].push(it.id); });
      const achados = [];
      if (ids.curso.length) {
        const { data } = await supabase.from('cursos_admin') // padrao-ok: vitrine opcional — falha esconde o bloco, a compra principal segue
          .select('id, titulo, subtitulo, descricao, preco, cor, emoji, capa_url').in('id', ids.curso).eq('ativo', true);
        (data || []).forEach(c => achados.push({ ...c, tipo: 'curso' }));
      }
      if (ids.ebook.length) {
        const { data } = await supabase.from('ebooks_admin') // padrao-ok: vitrine opcional — falha esconde o bloco, a compra principal segue
          .select('id, titulo, descricao, preco, capa_url').in('id', ids.ebook).eq('ativo', true);
        (data || []).forEach(e => achados.push({ ...e, tipo: 'ebook' }));
      }
      const ordenados = lista.map(cfg => {
        const achado = achados.find(a => a.id === cfg.id && a.tipo === cfg.tipo);
        if (!achado) return null;
        const pct = Math.max(0, Math.min(90, Number(cfg.desconto_pct) || 0));
        return { ...achado, desconto_pct: pct, valor_cheio: Number(achado.preco) || 0,
                 valor_com_desconto: Math.round((Number(achado.preco) || 0) * (1 - pct / 100) * 100) / 100 };
      }).filter(Boolean);
      if (!cancelado) setUpsell(ordenados);
    })();
    return () => { cancelado = true; };
  }, [produto]);

  // ── PREÇO VIGENTE E DOWNSELL, PELO SERVIDOR ────────────────────────────────
  // Duas RPCs em vez de conta na tela. A da esquerda decide QUANTO custa agora (janela de
  // oferta aberta ou preço cheio); a da direita diz o que oferecer a quem não vai comprar.
  useEffect(() => {
    if (!produto?.id) return undefined;
    let cancelado = false;
    (async () => {
      const [{ data: v, error: eV }, { data: d }] = await Promise.all([
        oferta
          ? supabase.rpc('produto_preco_campanha', { p_tipo: tipo, p_id: produto.id, p_oferta: oferta })
          : supabase.rpc('produto_preco_vigente', { p_tipo: tipo, p_id: produto.id }),
        supabase.rpc('produto_downsell', { p_tipo: tipo, p_id: produto.id }), // padrao-ok: downsell é oferta secundária — sem ela a venda principal segue inteira
      ]);
      if (cancelado) return;
      // Falha aqui NÃO pode virar "produto gratuito" nem "oferta encerrada": sem resposta
      // do servidor a tela cai no preço do cadastro, que é o comportamento de sempre.
      if (eV) setErroLeitura(true);
      setVigente(v || null);
      setDownsell(d || null);
    })();
    return () => { cancelado = true; };
  }, [produto?.id, tipo, oferta]);

  // Relógio da contagem regressiva. Só liga quando há prazo à frente — intervalo rodando
  // à toa gasta bateria em página de venda, que é onde a pessoa mais demora.
  const fechaEm = vigente?.em_janela ? new Date(vigente.fecha_em).getTime() : 0;
  useEffect(() => {
    if (!fechaEm || fechaEm <= Date.now()) return undefined;
    const t = setInterval(() => setAgora(Date.now()), 1000);
    return () => clearInterval(t);
  }, [fechaEm]);

  const proximoBump = bumps.find(b =>
    !aceitos.some(a => a.id === b.id && a.tipo === b.tipo));
  // `precoCheio` é o do servidor quando ele respondeu; o do cadastro é a rede de segurança.
  const precoCheio = Number(vigente?.preco ?? produto?.preco) || 0;
  // Investidor Pro (top2) paga curso PAGO com o % cadastrado em `desconto_investidor_pro_pct`
  // (pedido do dono, 13/09: só vale pra cursos com preço de verdade, cadastrados daqui pra
  // frente — o vídeo introdutório gratuito é `cursoGratuito` e nem passa por aqui, `isPago`
  // já dá false pra ele). Aplica sobre o preço VIGENTE (já considerando janela promocional,
  // se houver) — os dois descontos empilham, o pro nunca some por causa de uma promoção.
  const descontoProPct = (tipo === 'curso' && role === 'top2')
    ? Number(produto?.desconto_investidor_pro_pct || 0) : 0;
  // Assinante do MESMO plano que o curso concede (05/12, dono): paga a diferença (preço − meses ×
  // mensalidade) e segue pagando a assinatura, sem ganhar os meses. Espelha comprar_produto_iniciar.
  // `assinante_soma_meses` (22/12, PPA7D): paga o preço cheio e soma os meses ao período que já tem.
  const pagaDiferenca = tipo === 'curso' && !produto?.assinante_soma_meses && ['top2', 'top2_anual'].includes(role)
    && produto?.concede_plano === 'top2' && Number(produto?.concede_meses) > 0 && Number(precoTop2Cheio) > 0;
  const precoBase = pagaDiferenca
    ? Math.max(0, Math.round((precoCheio - Number(produto.concede_meses) * Number(precoTop2Cheio)) * 100) / 100)
    : descontoProPct > 0
      ? Math.round(precoCheio * (1 - descontoProPct / 100) * 100) / 100
      : precoCheio;
  const totalComExtras = precoBase
    + aceitos.reduce((soma, a) => soma + (Number(a.valor_com_desconto) || 0), 0);
  // Cartão parcelado com juro repassado (05/12, PPA7D). Exibição apenas: quem fixa o valor
  // cobrado é o servidor, a partir do mesmo cadastro.
  const parcelasCartao = tipo === 'curso' ? (Number(produto?.cartao_parcelas) || 0) : 0;
  // Mesma conta da cobrança (Asaas/Mercado Pago): total = parcela arredondada × nº de parcelas (29/12: a página mostrava 6 centavos a menos).
  const { total: totalCartao } = cartaoCursoParcelado(totalComExtras, parcelasCartao, parcelasCartao, produto?.cartao_acrescimo_pct);
  const brl = (v) => Number(v).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const seletorMeio = parcelasCartao > 0 && !boleto && (
    <div role="radiogroup" aria-label="Forma de pagamento" style={{ display: 'grid', gap: 8, marginBottom: 10 }}>
      {[
        { k: 'boleto', t: 'À vista no boleto', v: `R$ ${brl(totalComExtras)}`, d: 'Acesso liberado assim que o banco compensar (1 a 3 dias úteis).' },
        { k: 'pix', t: 'À vista no Pix', v: `R$ ${brl(totalComExtras)}`, d: 'Acesso liberado assim que o Pix for confirmado.' },
        { k: 'cartao', t: 'Parcelado no cartão', v: `até ${parcelasCartao}x de R$ ${brl(totalCartao / parcelasCartao)}`, d: `Você escolhe em quantas vezes: de 1x sem juros a ${parcelasCartao}x (total R$ ${brl(totalCartao)}). Acesso na hora.` },
      ].map((o) => (
        <label key={o.k} style={{ display: 'flex', gap: 10, alignItems: 'flex-start', cursor: 'pointer', padding: '10px 12px', borderRadius: 10,
          border: `2px solid ${meio === o.k ? NAVY : '#e2e8f0'}`, background: meio === o.k ? corSuave(NAVY, '08') : 'white' }}>
          <input type="radio" name="meio" checked={meio === o.k} onChange={() => { setMeio(o.k); setEscolheuMeio(true); }} style={{ marginTop: 3 }} />
          <span style={{ flex: 1 }}>
            <span style={{ display: 'flex', justifyContent: 'space-between', gap: 8, fontWeight: 700, fontSize: 14, color: '#0f172a' }}>
              <span>{o.t}</span><span>{o.v}</span>
            </span>
            <span style={{ display: 'block', fontSize: 12, color: '#64748b', marginTop: 2 }}>{o.d}</span>
          </span>
        </label>
      ))}
    </div>
  );
  const painelBoleto = boleto && (
    <div style={{ border: `1px solid ${corSuave(NAVY, '33')}`, borderRadius: 12, padding: 14, marginBottom: 10, background: '#f8fafc' }}>
      <div style={{ fontWeight: 800, fontSize: 15, color: '#0f172a', marginBottom: 4 }}>Seu boleto está pronto</div>
      <div style={{ fontSize: 12.5, color: '#475569', marginBottom: 10 }}>
        R$ {brl(totalComExtras)}{boleto.vencimento ? ` · vence em ${boleto.vencimento.split('-').reverse().join('/')}` : ''}. O acesso é liberado sozinho quando o banco compensar.
      </div>
      {boleto.linha && (
        <>
          <div style={{ fontFamily: 'monospace', fontSize: 12.5, wordBreak: 'break-all', background: 'white', border: '1px solid #e2e8f0', borderRadius: 8, padding: '8px 10px', marginBottom: 8 }}>{boleto.linha}</div>
          <button className="bp-btn-hover" onClick={() => { navigator.clipboard?.writeText(boleto.linha).then(() => setLinhaCopiada(true)).catch(() => setLinhaCopiada(false)); }}
            style={{ width: '100%', padding: 12, background: VERDE, color: 'white', border: 'none', borderRadius: 10, fontWeight: 800, fontSize: 14, cursor: 'pointer', marginBottom: 8 }}>
            {linhaCopiada ? 'Linha digitável copiada ✓' : 'Copiar linha digitável'}
          </button>
        </>
      )}
      <a href={boleto.url} target="_blank" rel="noopener noreferrer"
        style={{ display: 'block', textAlign: 'center', padding: 11, border: `1px solid ${NAVY}`, borderRadius: 10, color: NAVY, fontWeight: 700, fontSize: 14, textDecoration: 'none' }}>
        Abrir boleto em PDF
      </a>
      <button onClick={() => { setBoleto(null); setAguardando(false); setLinhaCopiada(false); }}
        style={{ marginTop: 8, width: '100%', background: 'none', border: 'none', color: '#64748b', fontSize: 12, cursor: 'pointer', textDecoration: 'underline' }}>
        Prefiro pagar de outra forma
      </button>
    </div>
  );

  // Quanto falta, em texto. Dias só aparecem quando existem: "0d 04h" faz o prazo parecer
  // maior do que é, e é o oposto do que a contagem existe para provocar.
  const restante = (() => {
    if (!fechaEm) return '';
    const s = Math.floor((fechaEm - agora) / 1000);
    if (s <= 0) return '';
    const d = Math.floor(s / 86400), h = Math.floor((s % 86400) / 3600);
    const m = Math.floor((s % 3600) / 60), sec = s % 60;
    if (d > 0) return `${d}d ${String(h).padStart(2, '0')}h ${String(m).padStart(2, '0')}min`;
    return `${String(h).padStart(2, '0')}h ${String(m).padStart(2, '0')}min ${String(sec).padStart(2, '0')}s`;
  })();

  // Investidor Pro (top2) continua com eBook 100% grátis (bônus do plano), mas NÃO tem mais
  // curso pago automático de graça (pedido do dono, 13/09) — passa a pagar com o desconto
  // configurado no curso. Os demais planos pagos e a equipe interna seguem com acesso total
  // a tudo, sem mudança nenhuma.
  const PLANOS_ACESSO_TOTAL_CURSO = ['assessorado', 'clube', 'analista', 'consultor', 'advogado', 'admin']; // = aula_pode_assistir
  const temPlano = user && (tipo === 'curso'
    ? PLANOS_ACESSO_TOTAL_CURSO.includes(role)
    : ['top2', 'assessorado', 'clube', 'analista', 'advogado', 'admin'].includes(role) && !(role === 'top2' && ['avulso', 'bonus'].includes(produto?.colecao)));
  const temAcesso = temPlano || comprouAvulso;
  const isPago = precoBase > 0;
  // Pagar exige o termo aceito e, para produto pago, os dados da nota completos. Se a leitura dos dados falhou
  // (nfPerfil null), não trava a venda: o servidor segue com o que tiver do perfil.
  const termoOk = aceitouTermo && (!isPago || !nfPerfil || nfPerfil.completo);

  // ── GATILHO 4: INTENÇÃO DE SAÍDA ───────────────────────────────────────────
  // Dispara UMA vez por sessão, só para quem não tem acesso e tem downsell configurado.
  // No desktop, o cursor saindo pelo topo da janela é o sinal clássico. No celular não
  // existe "sair pelo topo": lá o gatilho é chegar ao fim da página sem ter comprado —
  // e nunca sequestrar o botão voltar, que é hostil e o usuário percebe.
  useEffect(() => {
    if (!downsell || temAcesso || mostrarDownsell) return undefined;
    let jaViu = false;
    try { jaViu = sessionStorage.getItem(`ds_${tipo}_${id}`) === '1'; } catch { /* sessão indisponível: mostra */ }
    if (jaViu) return undefined;

    const abrir = () => {
      setMostrarDownsell(true);
      try { sessionStorage.setItem(`ds_${tipo}_${id}`, '1'); } catch { /* segue sem lembrar */ }
    };
    const aoSair = (e) => { if (e.clientY <= 0) abrir(); };
    document.addEventListener('mouseout', aoSair);

    let obs = null;
    const fim = document.getElementById('fim-da-pagina');
    if (fim && 'IntersectionObserver' in window) {
      obs = new IntersectionObserver(es => { if (es.some(x => x.isIntersecting)) abrir(); }, { threshold: 0.6 });
      obs.observe(fim);
    }
    return () => { document.removeEventListener('mouseout', aoSair); obs?.disconnect(); };
  }, [downsell, temAcesso, mostrarDownsell, tipo, id]);

  // A cor vem da MARCA, não do cadastro (26/08): produto não escolhe mais identidade
  // visual. `produto.cor` continua no banco e é ignorado aqui de propósito.
  const cor = corDoProduto(produto);
  const bgCor = cor + '20';

  // Descreve o mecanismo do bônus no termo (12/09) — o termo precisa dizer o que é proposto,
  // independente de qual escolha a pessoa vai fazer no checkbox `cienteRenovacao` mais abaixo.
  const bonusTermo = produto?.requer_cartao_bonus ? {
    meses: produto.concede_meses || 1,
    planoNome: 'Investidor Pro',
    precoAssinatura: precoTop2Cheio ? `R$ ${precoTop2Cheio.toLocaleString('pt-BR', { minimumFractionDigits: 2 })}` : undefined,
  } : undefined;

  // Garantia estendida do curso e o que a compra inclui (22/12, PPA7D): o termo tem de dizer o que a página promete.
  // Oferta da turma confirmada pelo servidor: muda o texto da página, os bônus e o termo.
  const turma = tipo === 'curso' && !!vigente?.oferta_campanha;
  // Enquanto o servidor não responde ao código, a página não mostra preço: apareceria o normal por um instante.
  const lendoOferta = !!oferta && !vigente && !erroLeitura;
  const precoTextoVenda = precoBase > 0 && !lendoOferta ? `R$ ${brl(precoBase)}` : null;
  const parcelaTextoVenda = precoTextoVenda && parcelasCartao > 0 ? `ou até ${parcelasCartao}x de R$ ${brl(totalCartao / parcelasCartao)} no cartão` : null;
  const precoCheioTextoVenda = turma && Number(vigente.preco_cheio) > precoBase ? `R$ ${brl(vigente.preco_cheio)}` : null;
  // Compra sem código não leva o módulo de bônus (cursos_admin.bonus_so_oferta_desde): a página não pode listá-lo.
  const aulasDaOferta = produto?.bonus_so_oferta_desde && !turma ? aulas.filter((a) => a.modulo !== 'Bônus') : aulas;
  const garantiaTermo = tipo === 'curso' && Number(produto?.garantia_dias) > 7
    ? { garantiaDias: Number(produto.garantia_dias), inclui: conteudoVenda(produto, turma)?.termoInclui } : {};

  // ── O CARTÃO DO DOWNSELL ───────────────────────────────────────────────────
  // Usado em dois lugares (dentro da buy box e no aviso de saída), então mora aqui.
  //
  // O CICLO É DE QUEM PAGA (correção do dono, 27/08). Mensal ou anual se escolhe na tela
  // de pagamento, então este cartão não pode anunciar um ciclo como se estivesse decidido.
  //
  // ⚠️ E O ANUAL NÃO É MENSALIDADE (segunda correção do dono, 27/08). Eu dividia o anual por
  // 12 e escrevia "R$ 37,49/mês" — mas o plano anual é cobrado INTEGRAL, e o parcelamento é
  // do cartão, não do plano. Anunciar assim promete uma mensalidade que não existe: quem
  // chega no checkout vê R$ 449,90 e a conta não bate. O cartão mostra a MENSALIDADE real
  // e cita o anual pelo valor cheio, dizendo o que ele é.
  //
  // O link também não carrega `&ciclo=`: o checkout não lê esse parâmetro, e mandar um que
  // ninguém lê é prometer na URL o que a tela seguinte não cumpre.
  const CartaoDownsell = ({ compacto }) => {
    if (!downsell) return null;
    const ehPlano = downsell.tipo === 'plano';
    const anual = Number(downsell.preco_anual) || 0;   // valor CHEIO do ano, não dividido
    const mensal = Number(downsell.preco_mensal) || 0;
    // Economia do ano em reais — comparação honesta: 12 mensalidades contra o anual cheio.
    const economiaAnual = anual > 0 && mensal > 0 ? (mensal * 12) - anual : 0;
    const titulo = downsell.titulo
      || (ehPlano ? 'Ainda não é hora de investir no curso?' : 'Talvez este seja o seu ponto de partida');
    const texto = downsell.texto
      || (ehPlano
          ? 'Comece usando a ferramenta. Você encontra e avalia os leilões, e faz o curso quando fizer sentido.'
          : 'Um passo menor para começar hoje.');
    return (
      <div style={{ background: '#f8fafc', border: `1px solid ${cor}44`, borderRadius: 12, padding: compacto ? '14px 15px' : '18px 20px' }}>
        <div style={{ fontSize: compacto ? 14 : 16, fontWeight: 800, color: '#0f172a', marginBottom: 5 }}>{titulo}</div>
        <p style={{ fontSize: 13, color: '#475569', lineHeight: 1.6, margin: '0 0 12px' }}>{texto}</p>
        {ehPlano ? (
          <>
            <div style={{ fontSize: 20, fontWeight: 900, color: '#0f172a', marginBottom: 2 }}>
              R$ {(mensal || anual).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
              {mensal > 0 && <span style={{ fontSize: 14, fontWeight: 700 }}>/mês</span>}
            </div>
            <div style={{ fontSize: 12, color: '#64748b', marginBottom: 12, lineHeight: 1.5 }}>
              {downsell.nome}
              {anual > 0 && (
                <> — ou R$ {anual.toLocaleString('pt-BR', { minimumFractionDigits: 2 })} no plano anual
                  {economiaAnual > 0 && <>, economizando R$ {economiaAnual.toLocaleString('pt-BR', { minimumFractionDigits: 2 })} no ano</>}.
                  <strong> Você escolhe no pagamento.</strong></>
              )}
            </div>
            <button className="bp-btn-hover" onClick={() => { setMostrarDownsell(false); nav(`/checkout?plano=${downsell.plano}${ref ? `&ref=${ref}` : ''}`); }}
              style={{ width: '100%', padding: '13px', background: cor, color: '#fff', border: 'none', borderRadius: 10, fontWeight: 800, fontSize: 14.5, cursor: 'pointer' }}>
              Assinar o {downsell.nome} →
            </button>
          </>
        ) : (
          <>
            <div style={{ fontSize: 20, fontWeight: 900, color: '#0f172a', marginBottom: 2 }}>
              R$ {Number(downsell.preco || 0).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
              {Number(downsell.desconto_pct) > 0 && (
                <span style={{ fontSize: 14, fontWeight: 600, color: '#9ca3af', textDecoration: 'line-through', marginLeft: 8 }}>
                  R$ {Number(downsell.preco_cheio || 0).toLocaleString('pt-BR', { minimumFractionDigits: 2 })}
                </span>
              )}
            </div>
            <div style={{ fontSize: 12, color: '#64748b', marginBottom: 12 }}>{downsell.nome}</div>
            {/* Leva à página do produto em vez de "incluir no carrinho": o downsell é OUTRO
                produto, e a RPC de compra só precifica extras que estão na lista de ofertas
                deste aqui. Um botão de carrinho que o servidor recusaria seria uma venda
                perdida sem erro visível. Para somar ao carrinho, cadastre como upsell. */}
            <button className="bp-btn-hover" onClick={() => { setMostrarDownsell(false); nav(`/p/${downsell.produto_tipo}/${downsell.produto_id}${ref ? `?ref=${ref}` : ''}`); }}
              style={{ width: '100%', padding: '13px', background: cor, color: '#fff', border: 'none', borderRadius: 10, fontWeight: 800, fontSize: 14.5, cursor: 'pointer' }}>
              Ver {downsell.nome} →
            </button>
          </>
        )}
      </div>
    );
  };
  // (refParam saiu junto com os links da vitrine: os cartões agora incluem no carrinho
  // em vez de levar a outra página, então não há mais link para propagar o ?ref=.)

  const modulos = aulas.reduce((acc, a) => {
    const mod = a.modulo || 'Conteúdo';
    if (!acc[mod]) acc[mod] = [];
    acc[mod].push(a);
    return acc;
  }, {});

  const irInicio = () => nav('/'); // '/' resolve p/ HOME (logado) ou LANDING (deslogado)

  // GUARDA CONTRA CRASH DE RENDER (achado 12/09, via erros_cliente): o corpo desta tela
  // acessa `produto.capa_url`/`produto.titulo`/`produto.emoji` sem optional chaining — sem
  // este retorno antecipado, o PRIMEIRO render (antes do useEffect de carga resolver, com
  // `produto` ainda null) derrubava a página inteira com "null is not an object" — confirmado
  // em produção, rota /p/ebook/:id, vindo do link da campanha do bônus. `erroLeitura`
  // distingue "não consegui ler" (tentar de novo) de "realmente não existe/inativo" — a
  // mesma distinção da forma nº 1 do CLAUDE.md, aplicada aqui.
  if (loading) {
    return (
      <div style={{ minHeight: '100vh', display: 'flex', alignItems: 'center', justifyContent: 'center', background: '#f8fafc' }}>
        <div style={{ width: 34, height: 34, border: '3px solid #e2e8f0', borderTopColor: AZUL, borderRadius: '50%', animation: 'bp-spin 0.8s linear infinite' }} />
        <style>{'@keyframes bp-spin{to{transform:rotate(360deg)}}'}</style>
      </div>
    );
  }
  if (!produto) {
    return (
      <div style={{ minHeight: '100vh', display: 'flex', alignItems: 'center', justifyContent: 'center', background: '#f8fafc', padding: 24 }}>
        <div style={{ background: 'white', borderRadius: 18, padding: '36px 32px', maxWidth: 420, width: '100%', textAlign: 'center', boxShadow: `0 8px 28px ${corSuave(NAVY, '14')}` }}>
          <div style={{ fontSize: 40, marginBottom: 10 }}>{erroLeitura ? '⚠️' : '📭'}</div>
          <h2 style={{ margin: '0 0 8px', fontSize: 18, fontWeight: 800, color: NAVY }}>
            {erroLeitura ? 'Não conseguimos carregar este produto' : 'Produto não disponível'}
          </h2>
          <p style={{ margin: '0 0 20px', fontSize: 13.5, color: '#64748b', lineHeight: 1.6 }}>
            {erroLeitura
              ? 'Pode ter sido uma falha momentânea de conexão. Tente novamente.'
              : 'Este produto não existe ou não está mais disponível.'}
          </p>
          <button className="bp-btn-hover" onClick={() => (erroLeitura ? window.location.reload() : nav('/'))}
            style={{ padding: '12px 26px', background: AZUL, color: 'white', border: 'none', borderRadius: 10, fontWeight: 700, fontSize: 14.5, cursor: 'pointer' }}>
            {erroLeitura ? 'Tentar de novo' : 'Ir para o início'}
          </button>
        </div>
      </div>
    );
  }

  if (modoRapido && isPago && !temAcesso && (!produto.requer_cartao_bonus || rapidoBonus)) {
    return (
      <CheckoutRapido tipo={tipo} id={id} produto={produto} preco={totalComExtras} precoCheio={(Number(vigente?.preco_cheio) || precoCheio) + (totalComExtras - precoBase)}
        parcelas={parcelasCartao || 1} totalCartao={parcelasCartao ? totalCartao : totalComExtras} restante={restante} user={user} nomePerfil={nomePerfil}
        extras={[...aceitos.map(a => ({ tipo: a.tipo, id: a.id })), ...extraOferta]} refCod={refDaCompra()}
        rotuloVoltar={`Ver a página completa ${tipo === 'curso' ? 'do curso' : 'do e-book'}`}
        inclui={Array.isArray(vigente?.inclui) ? vigente.inclui : []} garantiaDias={Number(vigente?.garantia_dias) || null} meioInicial={escolheuMeio ? meio : null}
        termoTexto={termoDoProduto(`${tipo}_${id}`, { nome: produto?.titulo, valorLabel: `R$ ${brl(totalComExtras)}`, bonus: bonusTermo, ...garantiaTermo }).texto}
        termoVersao={versaoTermoProduto(`${tipo}_${id}`)}
        onPago={() => setComprouAvulso(true)}
        onEntrar={() => nav(`/login?produto=${tipo}:${id}${ref ? `&ref=${ref}` : ''}`)}
        onVerPagina={() => { try { sessionStorage.removeItem(chaveRapido); } catch { /* sessão indisponível */ } setModoRapido(false); setRapidoBonus(false); window.scrollTo(0, 0); }} />
    );
  }

  // Curso tem página de VENDA própria (11/12, dono): banner, fundo navy do vídeo e painéis de vidro.
  // eBook segue no layout claro de antes.
  const ehCurso = tipo === 'curso';
  const ehRevista = produto?.colecao === 'revista';
  // Checkout direto do produto com cartão do bônus (os eBooks): a cobrança dele só existe nesta caixa de compra,
  // então a tela mostra só ela, sem a apresentação.
  const soCompra = modoTela === '2' && isPago && !temAcesso;
  const verPagina = () => { try { sessionStorage.removeItem(chaveRapido); } catch { /* sessão indisponível */ } setModoTela(''); window.scrollTo(0, 0); };
  const irComprar = () => document.getElementById('comprar')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  return (
    <div style={{ minHeight: '100vh', background: ehCurso ? `linear-gradient(180deg, ${VITRINE.fundo} 0%, ${VITRINE.fundo2} 45%, ${VITRINE.fundo} 100%)` : '#f8fafc', color: '#111111' }}>
      {/* Header — logo CLICÁVEL (→ início) + botão de navegação de volta à plataforma. Antes a
          página não tinha nenhuma forma de voltar. paddingTop com safe-area (rota fora do MainLayout).
          Navy da marca (marca.js) — antes era um slate genérico sem relação com a identidade. */}
      <header style={{ background: ehCurso ? 'rgba(6,15,34,0.72)' : `linear-gradient(135deg, ${NAVY} 0%, #0d2a50 100%)`, backdropFilter: ehCurso ? 'blur(12px)' : undefined, WebkitBackdropFilter: ehCurso ? 'blur(12px)' : undefined, borderBottom: ehCurso ? '1px solid rgba(255,255,255,0.08)' : undefined, padding: '12px 20px', paddingTop: 'calc(12px + env(safe-area-inset-top, 0px))', display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, position: 'sticky', top: 0, zIndex: 20, boxShadow: '0 1px 0 rgba(255,255,255,0.06)' }}>
        <button onClick={irInicio} title="Ir para o início" style={{ display: 'flex', alignItems: 'center', gap: 10, background: 'none', border: 'none', cursor: 'pointer', padding: 0 }}>
          <img src="/logo.webp" alt="BidPro Brasil" width={98} height={36} style={{ height: 36, width: 'auto', display: 'block' }} />
        </button>
        <button onClick={irInicio} className="bp-btn-ghost" style={{ background: 'rgba(255,255,255,0.08)', color: '#fff', border: '1px solid rgba(255,255,255,0.18)', borderRadius: 9, padding: '8px 14px', fontWeight: 700, fontSize: 13, cursor: 'pointer', whiteSpace: 'nowrap' }}>
          {user ? '🏠 Ir para o início' : '← Voltar ao site'}
        </button>
      </header>

      {ehCurso && !soCompra && (
        <HeroVendaCurso produto={produto} temAcesso={temAcesso} turma={turma} precoCheioTexto={precoCheioTextoVenda}
          precoTexto={precoTextoVenda} parcelaTexto={parcelaTextoVenda}
          onComprar={irComprar} onAssistir={() => nav(`/membros/curso/${id}`)} />
      )}

      <div style={{ maxWidth: soCompra ? 480 : ehCurso ? 1080 : 1040, margin: '0 auto', padding: '32px 20px 60px', display: 'grid', gridTemplateColumns: soCompra ? 'minmax(0,1fr)' : 'minmax(0,1fr) 360px', gap: 36, alignItems: 'start', boxSizing: 'border-box' }} className="produto-grid">

        {/* Coluna esquerda, apresentação (estilo Amazon: capa inteira, título, autor, "sobre") */}
        {soCompra ? (
          <div style={{ display: 'flex', alignItems: 'center', gap: 14, marginBottom: -16 }}>
            {produto.capa_url && <img src={driveImage(produto.capa_url)} alt="" style={{ width: 64, borderRadius: 6, boxShadow: '0 4px 12px rgba(0,0,0,0.18)' }} />}
            <div style={{ minWidth: 0 }}>
              <h1 style={{ fontSize: 18, fontWeight: 900, lineHeight: 1.3, margin: 0, color: ehCurso ? '#fff' : '#111111' }}>{produto.titulo}</h1>
              <button type="button" onClick={verPagina} style={{ background: 'none', border: 'none', padding: 0, marginTop: 5, color: ehCurso ? '#93c5fd' : AZUL, fontSize: 12.5, fontWeight: 700, cursor: 'pointer', textDecoration: 'underline' }}>
                Ver a página completa {ehCurso ? 'do curso' : 'do e-book'}
              </button>
            </div>
          </div>
        ) : ehCurso ? <ConteudoVendaCurso produto={produto} aulas={aulasDaOferta} temAcesso={temAcesso} onComprar={irComprar}
          turma={turma} precoCheioTexto={precoCheioTextoVenda} precoTexto={precoTextoVenda} parcelaTexto={parcelaTextoVenda} /> : (
        <div>
          {/* Capa em card branco, INTEIRA (objectFit contain) — antes cortava o topo da imagem.
              Sombra com tinta navy da marca em vez de preto genérico. */}
          <div style={{ background: '#fff', borderRadius: 18, border: '1px solid #e5e7eb', padding: 20, display: 'flex', justifyContent: 'center', marginBottom: 24, boxShadow: `0 4px 20px ${corSuave(NAVY, '14')}` }}>
            {produto.capa_url
              ? <img src={driveImage(produto.capa_url)} alt={produto.titulo} style={{ maxWidth: '100%', maxHeight: 440, objectFit: 'contain', borderRadius: 8 }} />
              : <div style={{ width: '100%', height: 280, borderRadius: 8, background: `linear-gradient(135deg, ${cor} 0%, ${cor}88 100%)`, display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 72 }}>{tipo === 'curso' ? produto.emoji || '🎓' : '📖'}</div>}
          </div>

          <div style={{ fontSize: 11, fontWeight: 800, color: cor, textTransform: 'uppercase', letterSpacing: 1.5, marginBottom: 8 }}>{tipo === 'curso' ? 'Curso' : ehRevista ? 'Revista digital' : 'eBook'}</div>
          <h1 style={{ fontSize: 28, fontWeight: 900, lineHeight: 1.25, margin: '0 0 6px', color: '#111111' }}>{produto.titulo}</h1>
          <div style={{ fontSize: 13, color: '#6b7280', marginBottom: 16 }}>por <strong style={{ color: AZUL }}>BidPro Brasil</strong></div>
          {produto.subtitulo && <p style={{ color: '#374151', fontSize: 15, fontWeight: 600, margin: '0 0 16px' }}>{produto.subtitulo}</p>}
          {produto.descricao && (
            <div style={{ marginBottom: 24 }}>
              <div style={{ fontSize: 13, fontWeight: 800, color: '#111111', textTransform: 'uppercase', letterSpacing: 0.5, marginBottom: 10, paddingLeft: 10, borderLeft: `3px solid ${AZUL}` }}>{ehRevista ? 'Nesta edição' : `Sobre este ${tipo === 'curso' ? 'curso' : 'eBook'}`}</div>
              <p style={{ color: '#374151', fontSize: 14.5, lineHeight: 1.8, margin: 0, whiteSpace: 'pre-wrap' }}>{produto.descricao}</p>
            </div>
          )}

          {/* Conteúdo do curso */}
          {tipo === 'curso' && aulas.length > 0 && (
            <div>
              <div style={{ fontSize: 13, fontWeight: 800, color: '#111111', textTransform: 'uppercase', letterSpacing: 0.5, marginBottom: 12, paddingLeft: 10, borderLeft: `3px solid ${AZUL}` }}>
                Conteúdo do curso · {aulas.length} aulas
              </div>
              {Object.entries(modulos).map(([mod, licoes]) => (
                <div key={mod} style={{ marginBottom: 14 }}>
                  <div style={{ fontSize: 12.5, fontWeight: 700, color: '#fff', marginBottom: 4, padding: '8px 12px', background: NAVY, borderRadius: 8 }}>{mod}</div>
                  {licoes.map((l, i) => (
                    <div key={i} style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '9px 10px', fontSize: 13, color: '#4b5563', borderBottom: '1px solid #f3f4f6' }}>
                      <span style={{ fontSize: 11, color: l.gratis ? VERDE : '#9ca3af', fontWeight: l.gratis ? 700 : 400 }}>{l.gratis ? '▶ Grátis' : '🔒'}</span>
                      <span>{l.titulo}</span>
                    </div>
                  ))}
                </div>
              ))}
            </div>
          )}
        </div>

        )}

        {/* ── VITRINE "LEVE TAMBÉM" ─────────────────────────────────────────────
            Foto, descrição e um botão que INCLUI NO CARRINHO. Fica fora da caixa de
            compra (é escolha, não parte da oferta), mas soma no mesmo pedido — o cliente
            nunca sai desta página. */}
        {isPago && !soCompra && upsell.length > 0 && (
          <div style={{ marginTop: 36, paddingTop: 28, borderTop: '1px solid #e5e7eb' }}>
            <div style={{ fontSize: 13, fontWeight: 800, color: ehCurso ? '#fff' : '#111111', textTransform: 'uppercase', letterSpacing: 0.5, marginBottom: 4, paddingLeft: 10, borderLeft: `3px solid ${LATAO}` }}>
              Leve também
            </div>
            <div style={{ fontSize: 13, color: '#6b7280', marginBottom: 16, paddingLeft: 13 }}>
              Marque o que quiser levar junto — soma no mesmo pagamento, sem sair daqui.
            </div>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(240px, 1fr))', gap: 14 }}>
              {upsell.map(u => {
                const noCarrinho = aceitos.some(a => a.id === u.id && a.tipo === u.tipo);
                return (
                  <div key={`up-${u.tipo}-${u.id}`}
                    style={{ border: `1px solid ${noCarrinho ? VERDE : '#e5e7eb'}`, borderRadius: 14, overflow: 'hidden',
                      background: noCarrinho ? corSuave(VERDE, '0d') : '#fff', display: 'flex', flexDirection: 'column', boxShadow: noCarrinho ? `0 4px 14px ${corSuave(VERDE, '20')}` : '0 1px 3px rgba(0,0,0,0.04)', transition: 'box-shadow 0.15s' }}>
                    {u.capa_url
                      ? <div style={{ position: 'relative', height: 118, overflow: 'hidden' }}><ImagemInteira src={driveImage(u.capa_url)} /></div>
                      : <div style={{ height: 118, background: `linear-gradient(135deg, ${AZUL} 0%, ${AZUL}88 100%)`, display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 38 }}>{u.tipo === 'curso' ? (u.emoji || '🎓') : '📖'}</div>}
                    <div style={{ padding: '13px 14px', display: 'flex', flexDirection: 'column', flex: 1 }}>
                      <div style={{ fontSize: 10, fontWeight: 800, color: '#94a3b8', textTransform: 'uppercase', letterSpacing: 1, marginBottom: 4 }}>{u.tipo === 'curso' ? 'Curso' : 'eBook'}</div>
                      <div style={{ fontSize: 14.5, fontWeight: 700, color: '#111', lineHeight: 1.3, marginBottom: 5 }}>{u.titulo}</div>
                      {/* Descrição curta: o suficiente para decidir, sem virar outra página */}
                      {(u.subtitulo || u.descricao) && (
                        <div style={{ fontSize: 12.5, color: '#64748b', lineHeight: 1.45, marginBottom: 10,
                          display: '-webkit-box', WebkitLineClamp: 3, WebkitBoxOrient: 'vertical', overflow: 'hidden' }}>
                          {u.subtitulo || u.descricao}
                        </div>
                      )}
                      <div style={{ marginTop: 'auto' }}>
                        <div style={{ fontSize: 14, marginBottom: 9 }}>
                          {u.desconto_pct > 0 && (
                            <span style={{ color: '#94a3b8', textDecoration: 'line-through', marginRight: 6, fontSize: 13 }}>
                              R$ {u.valor_cheio.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                            </span>
                          )}
                          <strong style={{ color: VERDE, fontSize: 15.5 }}>
                            R$ {u.valor_com_desconto.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                          </strong>
                          {u.desconto_pct > 0 && (
                            <span style={{ color: '#B45309', fontWeight: 700, marginLeft: 6, fontSize: 12.5 }}>−{u.desconto_pct}%</span>
                          )}
                        </div>
                        <button type="button" className="bp-btn-hover"
                          onClick={() => setAceitos(noCarrinho
                            ? aceitos.filter(a => !(a.id === u.id && a.tipo === u.tipo))
                            : [...aceitos, u])}
                          style={{ width: '100%', padding: '9px', borderRadius: 9, fontSize: 13, fontWeight: 700, cursor: 'pointer',
                            border: noCarrinho ? `1px solid ${VERDE}` : '1px solid #cbd5e1',
                            background: noCarrinho ? VERDE : '#fff', color: noCarrinho ? '#fff' : '#334155' }}>
                          {noCarrinho ? '✓ No carrinho — remover' : '+ Incluir na compra'}
                        </button>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {/* Coluna direita, CTA (buy box estilo Amazon) */}
        <div id="comprar" style={{ position: 'sticky', top: 88, scrollMarginTop: 80 }}>
          <div style={{ background: 'white', borderRadius: 18, border: '1px solid #e5e7eb', padding: '28px 24px', boxShadow: `0 8px 28px ${corSuave(NAVY, '12')}`, borderTop: `3px solid ${AZUL}` }}>
            {/* ── GATILHO 1: A JANELA ESTÁ ABERTA ────────────────────────────
                Preço cheio riscado + quanto falta para fechar. A contagem fica ACIMA do
                preço porque é ela que explica por que o número está mais baixo hoje.
                Urgência em vermelho é convenção (não é decoração de marca — é estado). */}
            {vigente?.oferta_campanha && !vigente?.fecha_em && (
              <div style={{ background: '#f0fdf4', border: '1px solid #bbf7d0', borderRadius: 10, padding: '8px 12px', marginBottom: 14, fontSize: 12.5, fontWeight: 800, color: '#166534' }}>
                🎟️ {oferta.startsWith('TURMA-') ? 'Oferta de quem participou da palestra, com todos os bônus' : 'Condição especial da campanha aplicada'}
              </div>
            )}
            {vigente?.em_janela && vigente?.fecha_em && (
              <div style={{ background: '#fef2f2', border: '1px solid #fecaca', borderRadius: 10, padding: '10px 12px', marginBottom: 14 }}>
                <div style={{ fontSize: 11, fontWeight: 800, color: '#991b1b', textTransform: 'uppercase', letterSpacing: 0.8 }}>
                  ⏳ {oferta.startsWith('TURMA-') && vigente?.oferta_campanha ? 'Oferta de quem participou da palestra' : 'Oferta por tempo limitado'}
                </div>
                <div style={{ fontSize: 13.5, color: '#991b1b', fontWeight: 700, marginTop: 3 }}>
                  {restante ? `Encerra em ${restante}` : 'Encerrando agora'}
                </div>
              </div>
            )}
            <div style={{ fontSize: 32, fontWeight: 900, color: '#111111', marginBottom: 2 }}>
              {lendoOferta ? '…' : isPago ? `R$ ${precoBase.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}` : 'Gratuito'}
              {(vigente?.em_janela || vigente?.oferta_campanha) && Number(vigente.preco_cheio) > precoCheio && (
                <span style={{ fontSize: 17, fontWeight: 600, color: '#9ca3af', textDecoration: 'line-through', marginLeft: 10 }}>
                  R$ {Number(vigente.preco_cheio).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                </span>
              )}
              {descontoProPct > 0 && (
                <span style={{ fontSize: 17, fontWeight: 600, color: '#9ca3af', textDecoration: 'line-through', marginLeft: 10 }}>
                  R$ {precoCheio.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                </span>
              )}
            </div>
            {descontoProPct > 0 && (
              <div style={{ fontSize: 12.5, fontWeight: 800, color: '#0D63DB', marginBottom: 6 }}>
                🎁 {descontoProPct % 1 === 0 ? descontoProPct : descontoProPct.toLocaleString('pt-BR')}% de desconto por você já ser Investidor Pro
              </div>
            )}
            <div style={{ fontSize: 13, color: '#6b7280', marginBottom: 22 }}>
              {isPago ? 'Pagamento único' : 'Incluído na assinatura Investidor Pro'}
            </div>

            {/* ── GATILHO 2: AINDA NÃO ABRIU ─────────────────────────────────
                Distinto de "encerrada" de propósito: dizer que acabou o que ainda nem
                começou manda embora justamente quem chegou cedo. */}
            {vigente?.aguardando && (
              <div style={{ background: '#eff6ff', border: '1px solid #bfdbfe', borderRadius: 10, padding: '11px 13px', marginBottom: 16, fontSize: 13, color: '#1e40af', lineHeight: 1.55 }}>
                A condição especial abre em{' '}
                <strong>{new Date(vigente.abre_em).toLocaleString('pt-BR', { timeZone: 'America/Bahia', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })}</strong>.
              </div>
            )}

            {temAcesso ? (
              /* Já tem acesso */
              <>
                <div style={{ background: corSuave(VERDE, '10'), border: `1px solid ${corSuave(VERDE, '40')}`, borderRadius: 10, padding: '12px 14px', marginBottom: 16, fontSize: 13, color: VERDE, fontWeight: 700 }}>
                  ✅ Você já tem acesso a este conteúdo
                </div>
                <button className="bp-btn-hover" onClick={() => nav(tipo === 'curso' ? `/membros/curso/${id}` : `/membros/ebook/${id}`)}
                  style={{ width: '100%', padding: '14px', background: cor, color: 'white', border: 'none', borderRadius: 12, fontWeight: 800, fontSize: 15, cursor: 'pointer', marginBottom: 10 }}>
                  {tipo === 'curso' ? 'Acessar curso →' : ehRevista ? 'Ler a revista →' : 'Ler eBook →'}
                </button>
              </>
            ) : (
              /* Não tem acesso */
              <>
                <div style={{ background: corSuave(AZUL, '0d'), border: `1px solid ${corSuave(AZUL, '30')}`, borderRadius: 10, padding: '12px 14px', marginBottom: 20, fontSize: 13, color: AZUL, fontWeight: 600 }}>
                  {isPago
                    ? '📦 Adquira o acesso a este conteúdo'
                    : '⭐ Disponível para assinantes Investidor Pro'}
                </div>
                {/* ── ORDER BUMP: um de cada vez ──────────────────────────────
                    Mostra a PRÓXIMA oferta ainda não aceita. Ao aceitar, a seguinte
                    aparece — é assim que se chega a dois ou três cursos sem despejar
                    tudo de uma vez na cara de quem só queria um. */}
                {isPago && proximoBump && (
                  <div style={{ border: '2px dashed #7C3AED', background: '#faf5ff', borderRadius: 12, padding: '14px 15px', marginBottom: 16 }}>
                    <label style={{ display: 'flex', gap: 10, alignItems: 'flex-start', cursor: 'pointer' }}>
                      <input type="checkbox" checked={false} onChange={() => setAceitos([...aceitos, proximoBump])}
                        style={{ marginTop: 3, width: 17, height: 17, flexShrink: 0, cursor: 'pointer' }} />
                      <div>
                        <div style={{ fontSize: 12, fontWeight: 800, color: '#6D28D9', textTransform: 'uppercase', letterSpacing: 0.6, marginBottom: 4 }}>
                          Sim, quero incluir também
                        </div>
                        <div style={{ fontSize: 14, fontWeight: 700, color: '#111', lineHeight: 1.35, marginBottom: 4 }}>
                          {proximoBump.tipo === 'curso' ? '🎓' : '📖'} {proximoBump.titulo}
                        </div>
                        <div style={{ fontSize: 13.5 }}>
                          <span style={{ color: '#94a3b8', textDecoration: 'line-through', marginRight: 6 }}>
                            R$ {proximoBump.valor_cheio.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                          </span>
                          <strong style={{ color: '#047857', fontSize: 15 }}>
                            R$ {proximoBump.valor_com_desconto.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                          </strong>
                          <span style={{ color: '#6D28D9', fontWeight: 700, marginLeft: 6 }}>−{proximoBump.desconto_pct}%</span>
                        </div>
                      </div>
                    </label>
                  </div>
                )}

                {/* O que já foi aceito — com como TIRAR. Bump sem saída vira arrependimento
                    no cartão, e chargeback custa mais que a venda extra. */}
                {aceitos.length > 0 && (
                  <div style={{ marginBottom: 16 }}>
                    {aceitos.map(a => (
                      <div key={`ac-${a.tipo}-${a.id}`} style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, background: corSuave(VERDE, '0d'), border: `1px solid ${corSuave(VERDE, '40')}`, borderRadius: 9, padding: '9px 11px', marginBottom: 6 }}>
                        <div style={{ fontSize: 13, color: VERDE, fontWeight: 600, lineHeight: 1.3 }}>
                          ✓ {a.titulo}
                          <span style={{ display: 'block', fontWeight: 700, marginTop: 2 }}>
                            + R$ {a.valor_com_desconto.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                          </span>
                        </div>
                        <button type="button" onClick={() => setAceitos(aceitos.filter(x => !(x.id === a.id && x.tipo === a.tipo)))}
                          style={{ background: 'none', border: 'none', color: '#64748b', fontSize: 12, cursor: 'pointer', textDecoration: 'underline', flexShrink: 0 }}>
                          remover
                        </button>
                      </div>
                    ))}
                    <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 15, fontWeight: 800, color: '#111', paddingTop: 8, borderTop: '1px solid #e5e7eb' }}>
                      <span>Total</span>
                      <span>R$ {totalComExtras.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</span>
                    </div>
                  </div>
                )}
                {/* ── Bônus com cartão salvo (12/09): banner + checkbox de renovação ficam
                    AQUI, ANTES do fork logado/visitante — achado do dono: quem chega pelo
                    link da campanha está DESLOGADO, e o checkbox só aparecia depois de criar
                    conta, então parecia não existir. Agora aparece pra todo mundo, e quem
                    desmarcar já vê a reflexão abaixo, antes mesmo de decidir criar a conta.
                    Banner em dourado (LATAO, marca.js) — é um benefício-presente, o mesmo
                    acento "quente" que a marca reserva para esse tipo de destaque. */}
                {produto?.requer_cartao_bonus && (
                  <>
                    <div style={{ background: corSuave(LATAO, '14'), border: `1px solid ${corSuave(LATAO, '55')}`, borderRadius: 10, padding: '12px 14px', marginBottom: 12, fontSize: 12.5, color: '#7a5a13', lineHeight: 1.6 }}>
                      {/* 07/11, dono: o mês do Pro entra NA HORA e isso tem de estar escrito, não implícito. */}
                      🎁 Inclui <strong>{produto.concede_meses || 1} {(produto.concede_meses || 1) > 1 ? 'meses' : 'mês'} de Investidor Pro</strong> de cortesia, <strong>ativado na hora</strong>, assim que o pagamento é confirmado.
                    </div>
                    <label style={{ display: 'flex', alignItems: 'flex-start', gap: 8, fontSize: 12, color: '#475569', cursor: 'pointer', marginBottom: 10, background: '#f8fafc', border: '1px solid #e2e8f0', borderRadius: 10, padding: '10px 12px' }}>
                      <input type="checkbox" checked={cienteRenovacao} onChange={(e) => setCienteRenovacao(e.target.checked)} style={{ marginTop: 2, flexShrink: 0 }} />
                      <span>
                        Continuar automaticamente com a assinatura Investidor Pro
                        {precoTop2Cheio ? ` (R$ ${precoTop2Cheio.toLocaleString('pt-BR', { minimumFractionDigits: 2 })}/mês)` : ''} depois da cortesia,
                        cobrada no mesmo cartão. Cancele quando quiser.
                        <strong style={{ display: 'block', marginTop: 3, color: AZUL }}>
                          {cienteRenovacao
                            ? 'Marcado: sua assinatura continua sozinha depois da cortesia.'
                            : `Desmarcado: você leva o ${tipo === 'curso' ? 'curso' : 'eBook'} e a cortesia; ao fim dela a conta volta ao plano grátis, sem nenhuma cobrança.`}
                        </strong>
                      </span>
                    </label>
                    {/* Reflexão conforme o estado do checkbox (pedido do dono, 12/09): marcado
                        reforça o benefício (positivo); desmarcado questiona a desistência —
                        nenhuma das duas bloqueia, é só o pattern-interrupt de vendas, mesmo
                        espírito do popup de saída (CartaoDownsell) que já existe nesta tela. */}
                    {cienteRenovacao ? (
                      <div style={{ background: '#f0fdf4', border: '1px solid #bbf7d0', borderRadius: 10, padding: '12px 14px', marginBottom: 10, fontSize: 12.5, color: '#166534', lineHeight: 1.6, fontWeight: 600 }}>
                        Boa escolha: você vai continuar com acesso aos relatórios completos de mercado, edital e riscos, para tomar suas próximas decisões de arrematação com segurança e seguir construindo patrimônio.
                      </div>
                    ) : (
                      <div style={{ background: '#fef2f2', border: '1px solid #fecaca', borderRadius: 10, padding: '12px 14px', marginBottom: 10, fontSize: 12.5, color: '#991b1b', lineHeight: 1.6, fontWeight: 600 }}>
                        Antes de desmarcar: isso é dizer que você não tem interesse em continuar aprendendo a arrematar com segurança, nem em transformar seu resultado financeiro e construir patrimônio através dos leilões. Tem certeza?
                      </div>
                    )}
                  </>
                )}
                {user ? (
                  <>
                    {/* DADOS DA NOTA FISCAL (07/11, dono): pelo perfil. Completos → resumo e segue; faltando → completar. */}
                    {isPago && nfPerfil && (
                      <div style={{ marginBottom: 10 }}>
                        <DadosNotaFiscal key={nfPerfil.completo ? 'ok' : 'falta'} alvo={{ perfil: true }} nf={nfPerfil} soCpf
                          emailSugerido={user.email || ''} onSalvo={setNfPerfil} />
                      </div>
                    )}
                    {isPago && (
                      /* Termo PRÓPRIO de curso/ebook (conteúdo digital, acesso imediato, CDC art. 49) */
                      <label style={{ display: 'flex', alignItems: 'flex-start', gap: 8, fontSize: 12, color: '#475569', cursor: 'pointer', marginBottom: 10 }}>
                        <input type="checkbox" checked={aceitouTermo} onChange={(e) => setAceitouTermo(e.target.checked)} style={{ marginTop: 2, flexShrink: 0 }} />
                        <span>
                          Li e aceito o termo de contratação deste conteúdo digital.
                          <details style={{ marginTop: 4 }}>
                            <summary style={{ color: '#0D63DB', cursor: 'pointer', fontWeight: 600 }}>Ver termo (versão {versaoTermoProduto(`${tipo}_${id}`)})</summary>
                            <p style={{ margin: '6px 0 0', fontSize: 11.5, color: '#64748b', background: '#f8fafc', border: '1px solid #e2e8f0', borderRadius: 8, padding: '8px 10px', whiteSpace: 'pre-wrap' }}>
                              {termoDoProduto(`${tipo}_${id}`, { nome: produto?.titulo, valorLabel: `R$ ${precoBase.toLocaleString('pt-BR', { minimumFractionDigits: 2 })}`, bonus: bonusTermo, ...garantiaTermo }).texto}
                            </p>
                          </details>
                        </span>
                      </label>
                    )}
                    {produto?.requer_cartao_bonus ? (
                      !mostrarPagamentoBonus ? (
                        <button className="bp-btn-hover" onClick={() => { trackCheckoutIniciado(produto?.titulo || `${tipo} ${id}`, precoBase); setMostrarPagamentoBonus(true); }} disabled={!termoOk || aguardando}
                          title={!termoOk ? (aceitouTermo ? 'Complete os dados da nota fiscal para continuar' : 'Marque o aceite do termo para continuar') : undefined}
                          style={{ width: '100%', padding: '15px', background: cor, color: 'white', border: 'none', borderRadius: 12, fontWeight: 800, fontSize: 15, cursor: (termoOk && !aguardando) ? 'pointer' : 'default', marginBottom: 10, opacity: (termoOk && !aguardando) ? 1 : 0.7, boxShadow: (termoOk && !aguardando) ? `0 4px 14px ${corSuave(AZUL, '35')}` : 'none' }}>
                          {aguardando ? 'Aguardando pagamento…' : `Pagar R$ ${precoBase.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} com cartão →`}
                        </button>
                      ) : (
                        <div style={{ marginBottom: 10 }}>
                          <PagamentoServico
                            servico={{ produto_tipo: tipo, produto_id: id, ref: refDaCompra(), oferta, canal: canal || undefined, nome: produto?.titulo, valor: precoBase, descricao: produto?.titulo, proposito: 'produto_bonus', manterAssinatura: cienteRenovacao }}
                            soCartao
                            parcelasMax={1}
                            onGatewayBloqueado={pagarBonusAsaas}
                            onPago={() => {
                              // Mesmo formato de event_id do polling acima (dedup com o CAPI do servidor).
                              const uidCompra = effectiveUserId || user?.id;
                              const diaCompra = new Date().toISOString().slice(0, 10).replace(/-/g, '');
                              const eventID = uidCompra ? `pur_${uidCompra}_${tipo}_${id}_${diaCompra}` : undefined;
                              trackPlanContratado(produto?.titulo || `${tipo} ${id}`, precoBase, eventID, { email: user?.email, nome: nomePerfil || user?.user_metadata?.nome });
                              setComprouAvulso(true); setMostrarPagamentoBonus(false);
                            }}
                            onCancelar={() => setMostrarPagamentoBonus(false)}
                          />
                        </div>
                      )
                    ) : isPago ? (
                      /* Compra AVULSA do item (não precisa assinar) */
                      boleto ? painelBoleto : (<>
                      {seletorMeio}
                      <button className="bp-btn-hover" onClick={() => comprar()} disabled={comprando || aguardando || !termoOk}
                        title={!termoOk ? (aceitouTermo ? 'Complete os dados da nota fiscal para continuar' : 'Marque o aceite do termo para continuar') : undefined}
                        style={{ width: '100%', padding: '15px', background: cor, color: 'white', border: 'none', borderRadius: 12, fontWeight: 800, fontSize: 15, cursor: (comprando || aguardando || !termoOk) ? 'default' : 'pointer', marginBottom: 10, opacity: (comprando || aguardando || !termoOk) ? 0.7 : 1, boxShadow: (comprando || aguardando || !termoOk) ? 'none' : `0 4px 14px ${corSuave(AZUL, '35')}` }}>
                        {comprando ? 'Abrindo pagamento…' : aguardando ? 'Aguardando pagamento…'
                          : parcelasCartao > 0 ? (meio === 'cartao' ? `Pagar no cartão em até ${parcelasCartao}x` : `${meio === 'pix' ? 'Pagar no Pix:' : 'Gerar boleto de'} R$ ${brl(totalComExtras)}`)
                          : `Comprar por R$ ${precoBase.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`}
                      </button>
                      </>)
                    ) : (
                      <button className="bp-btn-hover" onClick={() => nav(`/checkout?plano=top2${ref ? `&ref=${ref}` : ''}`)}
                        style={{ width: '100%', padding: '15px', background: cor, color: 'white', border: 'none', borderRadius: 12, fontWeight: 800, fontSize: 15, cursor: 'pointer', marginBottom: 10, boxShadow: `0 4px 14px ${corSuave(AZUL, '35')}` }}>
                        Assinar Investidor Pro →
                      </button>
                    )}
                    {/* ── GATILHO 3: A SEGUNDA OPÇÃO ─────────────────────────────
                        Quando o produto tem downsell cadastrado, ele ocupa este lugar: é a
                        mesma função do botão genérico de assinatura, só que específica e
                        escrita para este produto. Sem downsell, o botão genérico continua. */}
                    {isPago && (downsell ? (
                      <div style={{ marginBottom: 12 }}><CartaoDownsell compacto /></div>
                    ) : (
                      <button className="bp-btn-hover-ghost" onClick={() => nav(`/checkout?plano=top2${ref ? `&ref=${ref}` : ''}`)}
                        style={{ width: '100%', padding: '12px', background: 'white', color: '#374151', border: '1px solid #e2e8f0', borderRadius: 12, fontWeight: 600, fontSize: 14, cursor: 'pointer', marginBottom: 12 }}>
                        Ou assine e desbloqueie todo o acervo
                      </button>
                    ))}
                    {aguardando && !boleto && (
                      <div style={{ background: corSuave(LATAO, '14'), border: `1px solid ${corSuave(LATAO, '55')}`, borderRadius: 10, padding: '10px 12px', fontSize: 12.5, color: '#7a5a13', marginBottom: 8 }}>
                        Finalize o pagamento na aba que abriu. Esta página libera o acesso sozinha assim que o Asaas confirmar.
                      </div>
                    )}
                    {erroCompra && (
                      <div style={{ background: '#fef2f2', border: '1px solid #fecaca', borderRadius: 10, padding: '10px 12px', fontSize: 12.5, color: '#b91c1c', marginBottom: 8 }}>{erroCompra}</div>
                    )}
                  </>
                ) : (
                  <>
                    {/* Cadastro inline (11/09): cria a conta e compra sem sair desta tela —
                        antes, o clique mandava para /login e a pessoa precisava voltar. */}
                    <input className="bp-input" type="text" placeholder="Nome completo" value={suNome} onChange={(e) => setSuNome(e.target.value)} autoComplete="name"
                      style={{ width: '100%', padding: '12px 14px', marginBottom: 8, border: '1px solid #e2e8f0', borderRadius: 10, fontSize: 14, boxSizing: 'border-box' }} />
                    <input className="bp-input" type="email" placeholder="E-mail" value={suEmail} onChange={(e) => setSuEmail(e.target.value)} autoComplete="email"
                      style={{ width: '100%', padding: '12px 14px', marginBottom: 8, border: '1px solid #e2e8f0', borderRadius: 10, fontSize: 14, boxSizing: 'border-box' }} />
                    <input className="bp-input" type="password" placeholder="Crie uma senha" value={suSenha} onChange={(e) => setSuSenha(e.target.value)} autoComplete="new-password"
                      style={{ width: '100%', padding: '12px 14px', marginBottom: 4, border: '1px solid #e2e8f0', borderRadius: 10, fontSize: 14, boxSizing: 'border-box' }} />
                    {suSenha && (
                      <div style={{ fontSize: 11, color: '#64748b', marginBottom: 8, lineHeight: 1.6 }}>
                        {requisitosSenha(suSenha).map((r, i) => (
                          <span key={i} style={{ marginRight: 8, color: r.ok ? VERDE : '#94a3b8' }}>{r.ok ? '✓' : '○'} {r.txt}</span>
                        ))}
                      </div>
                    )}
                    <label style={{ display: 'flex', alignItems: 'flex-start', gap: 8, fontSize: 12, color: '#475569', cursor: 'pointer', marginBottom: isPago ? 6 : 10 }}>
                      <input type="checkbox" checked={suLgpd} onChange={(e) => setSuLgpd(e.target.checked)} style={{ marginTop: 2, flexShrink: 0 }} />
                      <span>Aceito os Termos de Uso e a Política de Privacidade.</span>
                    </label>
                    {isPago && (
                      /* Termo PRÓPRIO de curso/ebook (conteúdo digital, acesso imediato, CDC art. 49) */
                      <label style={{ display: 'flex', alignItems: 'flex-start', gap: 8, fontSize: 12, color: '#475569', cursor: 'pointer', marginBottom: 10 }}>
                        <input type="checkbox" checked={aceitouTermo} onChange={(e) => setAceitouTermo(e.target.checked)} style={{ marginTop: 2, flexShrink: 0 }} />
                        <span>
                          Li e aceito o termo de contratação deste conteúdo digital.
                          <details style={{ marginTop: 4 }}>
                            <summary style={{ color: '#0D63DB', cursor: 'pointer', fontWeight: 600 }}>Ver termo (versão {versaoTermoProduto(`${tipo}_${id}`)})</summary>
                            <p style={{ margin: '6px 0 0', fontSize: 11.5, color: '#64748b', background: '#f8fafc', border: '1px solid #e2e8f0', borderRadius: 8, padding: '8px 10px', whiteSpace: 'pre-wrap' }}>
                              {termoDoProduto(`${tipo}_${id}`, { nome: produto?.titulo, valorLabel: `R$ ${precoBase.toLocaleString('pt-BR', { minimumFractionDigits: 2 })}`, bonus: bonusTermo, ...garantiaTermo }).texto}
                            </p>
                          </details>
                        </span>
                      </label>
                    )}
                    {suErro && (
                      <div style={{ background: '#fef2f2', border: '1px solid #fecaca', borderRadius: 10, padding: '10px 12px', fontSize: 12.5, color: '#b91c1c', marginBottom: 8 }}>{suErro}</div>
                    )}
                    {captcha.widget}
                    {isPago && seletorMeio}
                    <button className="bp-btn-hover" onClick={criarContaEComprar} disabled={suLoading || comprando || captcha.pendente}
                      style={{ width: '100%', padding: '15px', background: cor, color: 'white', border: 'none', borderRadius: 12, fontWeight: 800, fontSize: 15, cursor: (suLoading || comprando) ? 'default' : 'pointer', marginBottom: 10, opacity: (suLoading || comprando) ? 0.7 : 1, boxShadow: (suLoading || comprando) ? 'none' : `0 4px 14px ${corSuave(AZUL, '35')}` }}>
                      {suLoading || comprando ? 'Só um instante…' : isPago ? (parcelasCartao > 0 && meio === 'cartao' ? `Criar conta e pagar no cartão em até ${parcelasCartao}x →` : `Criar conta e comprar por R$ ${parcelasCartao > 0 ? brl(totalComExtras) : precoBase.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} →`) : 'Criar conta e assinar Investidor Pro →'}
                    </button>
                    <button className="bp-btn-hover-ghost" onClick={() => nav(`/login?produto=${tipo}:${id}${isPago ? '' : `&plano=top2`}${ref ? `&ref=${ref}` : ''}`)}
                      style={{ width: '100%', padding: '12px', background: 'white', color: '#374151', border: '1px solid #e2e8f0', borderRadius: 12, fontWeight: 600, fontSize: 14, cursor: 'pointer', marginBottom: 16 }}>
                      Já tenho conta, Entrar
                    </button>
                  </>
                )}
                {!isPago && (
                  <div style={{ textAlign: 'center', fontSize: 12, color: '#94a3b8', marginTop: 4 }}>
                    Incluído no plano <strong>Investidor Pro</strong>
                  </div>
                )}
              </>
            )}

            <button onClick={() => nav('/')} style={{ marginTop: 16, width: '100%', background: 'none', border: 'none', color: '#94a3b8', fontSize: 12, cursor: 'pointer' }}>
              ← Voltar para o início
            </button>
          </div>
          {isPago && !soCompra && (
            <LinksVendaParceiro tipo={tipo} id={id} nome={produto.titulo} soParceiro titulo="Vender como parceiro"
              legenda="A página de venda apresenta tudo; o checkout direto abre no pagamento. Os dois levam o seu código. Só você, parceiro, vê esta caixa."
              style={{ background: '#fff', border: '1px solid #e5e7eb', borderRadius: 14, padding: '16px 18px', marginTop: 14 }} />
          )}
        </div>
      </div>

      {/* Sentinela do gatilho de saída no celular: chegar aqui sem ter comprado é o
          equivalente móvel do cursor saindo pelo topo da janela. */}
      <div id="fim-da-pagina" style={{ height: 1 }} />

      {/* ── GATILHO 4: O AVISO DE SAÍDA ────────────────────────────────────────
          Aparece uma vez por sessão e fecha em qualquer clique fora, no X ou no Esc.
          Nada de segurar a pessoa na página: quem quer sair vai sair, e prender só
          garante que ela não volte. */}
      {mostrarDownsell && downsell && !temAcesso && (
        <div role="dialog" aria-modal="true" onClick={() => setMostrarDownsell(false)}
          style={{ position: 'fixed', inset: 0, background: `${NAVY}cc`, zIndex: 120, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 18 }}>
          <div onClick={e => e.stopPropagation()}
            style={{ background: '#fff', borderRadius: 18, maxWidth: 420, width: '100%', padding: '22px 20px', boxShadow: '0 24px 64px rgba(0,0,0,0.35)' }}>
            <button onClick={() => setMostrarDownsell(false)} aria-label="Fechar"
              style={{ float: 'right', background: 'none', border: 'none', fontSize: 20, color: '#94a3b8', cursor: 'pointer', lineHeight: 1 }}>×</button>
            <CartaoDownsell />
            <button onClick={() => setMostrarDownsell(false)}
              style={{ width: '100%', marginTop: 10, background: 'none', border: 'none', color: '#94a3b8', fontSize: 12.5, cursor: 'pointer' }}>
              Agora não, obrigado
            </button>
          </div>
        </div>
      )}

      <style>{`
        @media (max-width: 700px) { .produto-grid { grid-template-columns: 1fr !important; } }
        .bp-btn-hover:not(:disabled):hover { filter: brightness(0.93); transform: translateY(-1px); }
        .bp-btn-hover:not(:disabled):active { transform: translateY(0); filter: brightness(0.87); }
        .bp-btn-hover-ghost:hover { background: #f8fafc !important; border-color: #cbd5e1 !important; }
        .bp-btn-ghost:hover { background: rgba(255,255,255,0.16) !important; }
        .bp-input:focus { outline: none; border-color: ${AZUL} !important; box-shadow: 0 0 0 3px ${corSuave(AZUL, '20')}; }
      `}</style>
    </div>
  );
}
