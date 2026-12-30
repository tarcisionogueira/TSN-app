import React, { useState, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { Play, CheckCircle2, ChevronRight, Crown } from 'lucide-react';
import { PLANOS } from '../data/cursos';
import { driveImage } from '../utils/driveUrl';
import CapaCurso from '../components/CapaCurso';
import ImagemInteira from '../components/ImagemInteira';
import { supabase } from '../utils/supabase';
import { useAuth } from '../contexts/AuthContext';
import { VITRINE as V } from '../utils/vitrineCurso';
import { cursoLiberadoPorPlano, ebookLiberadoPorPlano, soBonus } from '../utils/posseCurso';
import MinhasNotas from '../components/MinhasNotas';
import LinksVendaParceiro from '../components/LinksVendaParceiro';

// Progresso salvo no localStorage (fallback)
function getProgressoLocal() {
  try { return JSON.parse(localStorage.getItem('tsn_progresso') || '{}'); } catch { return {}; }
}

function getPlano() {
  return localStorage.getItem('tsn_plano_membro') || 'explorador';
}


// Selo de acesso/preço no estilo "vitrine" (Amazon): grátis, incluso no plano, ou preço.
//
// 02/09 — O PREÇO MANDA, E A RAZÃO É QUE O SERVIDOR JÁ DECIDE ASSIM. A RPC de entitlement
// `obter_arquivo_ebook` libera o arquivo com `if coalesce(preco,0) = 0`; esta vitrine olhava
// a flag `gratuito` ANTES do preço. O "Lucre Antes de Arrematar" estava com preço 49,90 e
// `gratuito = true`: o card anunciava "Grátis" e o servidor recusava o arquivo a quem não
// tinha plano — promessa que o backend não cumpre, pior do que um rótulo errado. As duas
// pontas passam a ler o mesmo critério, e mudar o preço na tela de Produtos basta.
function acessoMaterial(m, plano) {
  if (m.gratuito && !(Number(m.preco) > 0)) return { txt: 'Grátis', cor: '#059669', bg: '#dcfce7' };
  const incluso = m.assinatura || (Array.isArray(m.planos_gratis) && m.planos_gratis.includes(plano));
  if (incluso) return { txt: 'Incluso no seu plano', cor: '#0D63DB', bg: '#eff6ff' };
  const preco = Number(m.preco) || 0;
  return preco > 0
    ? { txt: `R$ ${preco.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`, cor: '#111', bg: '#f1f5f9' }
    : { txt: 'Grátis', cor: '#059669', bg: '#dcfce7' };
}

// Placeholder de capa de ebook com gradiente e inicial
function EbookCover({ titulo }) {
  const colors = [
    ['#6366f1','#4f46e5'],
    ['#0ea5e9','#0284c7'],
    ['#10b981','#059669'],
    ['#f59e0b','#d97706'],
    ['#ef4444','#dc2626'],
    ['#8b5cf6','#7c3aed'],
  ];
  const idx = titulo ? titulo.charCodeAt(0) % colors.length : 0;
  const [c1, c2] = colors[idx];
  const letra = titulo?.[0]?.toUpperCase() || '?';
  return (
    <div style={{ width:'100%', aspectRatio:'2/3', background:`linear-gradient(135deg,${c1},${c2})`, display:'flex', flexDirection:'column', alignItems:'center', justifyContent:'center', gap:8 }}>
      <div style={{ fontSize:48, fontWeight:900, color:'white', lineHeight:1 }}>{letra}</div>
      <div style={{ fontSize:9, color:'rgba(255,255,255,0.7)', fontWeight:700, textTransform:'uppercase', letterSpacing:1 }}>eBook</div>
    </div>
  );
}

// Capa do ebook: imagem quando há capa_url VÁLIDA; se faltar OU a imagem falhar (URL quebrada —
// ex.: um PDF enviado por engano no campo da capa), cai no EbookCover (nunca deixa caixa branca).
// `onLoad` confere `naturalWidth`: um arquivo corrompido/truncado no upload pode responder 200
// com o mimetype certo e ainda assim não decodificar como imagem — nesse caso o navegador NÃO
// dispara `onError` (a requisição teve sucesso), só teria disparado o `onError` para falha de
// rede/HTTP. Achado real (07/09): "Lucre Antes de Arrematar" com capa 100% presente e pública no
// Storage (239KB, mimetype image/jpeg) e mesmo assim caixa branca — sem este check, o defeito
// não tinha como se auto-corrigir.
function EbookCapa({ capa, titulo }) {
  const [erro, setErro] = useState(false);
  if (!capa || erro) return <EbookCover titulo={titulo} />;
  return (
    <ImagemInteira src={driveImage(capa)} alt={titulo}
      onError={() => setErro(true)}
      onLoad={(e) => { if (!e.currentTarget.naturalWidth) setErro(true); }} />
  );
}

// ÁREA DE MEMBROS (19/12, arena; dono: "parece desorganizado, como se faltasse algo; não aumenta a credibilidade").
// Mesmo tema escuro da vitrine do curso. O aluno vê primeiro o que ELE tem ("Meus cursos", sem preço) e depois o que
// pode conhecer ("Disponíveis para você", com preço, levando à página de venda). Saíram: o chip de plano vazio, os
// filtros que davam lista vazia, o "∞ acesso", a janela antiga de simular plano e o pacote fixo no código. O botão de
// afiliado saiu dos cards e foi para uma faixa própria, só de parceiro.
// LEITURA QUE FALHA NÃO VIRA CONTEÚDO: catálogo ilegível mostra aviso + "tentar de novo"; progresso ilegível não
// pinta 0%; posse ilegível (ou modo suporte, em que a RLS das compras devolve vazio SEM erro) deixa o card neutro,
// sem preço — nunca põe o curso do aluno à venda para ele.
export default function Membros() {
  const nav = useNavigate();
  const { user, role, effectiveUserId, nome } = useAuth();
  const plano = role || getPlano();
  const alvoId = effectiveUserId || user?.id;
  const suporte = !!(user?.id && alvoId && alvoId !== user.id);
  const [progresso, setProgresso] = useState(getProgressoLocal());
  const [progressoErro, setProgressoErro] = useState(false);
  const [cursos, setCursos] = useState([]);
  const [ebooks, setEbooks] = useState([]);
  const [carregando, setCarregando] = useState(true);
  const [erroCatalogo, setErroCatalogo] = useState('');
  const [tentativa, setTentativa] = useState(0);
  const [posse, setPosse] = useState(null); // Set de 'tipo:id' comprados; null = não sei (falha ou suporte)
  const [bonus, setBonus] = useState(new Set()); // 'tipo:id' recebidos como bônus de outra compra (via_bonus)
  const [leitura, setLeitura] = useState({}); // { [ebook_id]: {pct, pagina, total_paginas} }
  const [categoria, setCategoria] = useState('Todos');
  const [ehParceiro, setEhParceiro] = useState(false);
  const [meuCodigo, setMeuCodigo] = useState('');

  // PARCEIRO: link de afiliado reutilizável (codigo_indicacao fixo do parceiro).
  useEffect(() => {
    if (!user?.id) { setEhParceiro(false); return; }
    supabase.from('perfis').select('parceiro_aceite_em, codigo_indicacao').eq('id', alvoId).maybeSingle()
      .then(async ({ data, error }) => {
        if (error) console.warn('[membros] perfil de parceiro ilegivel:', error.message);
        const parceiro = !!data?.parceiro_aceite_em || role === 'admin';
        setEhParceiro(parceiro);
        if (!parceiro) return;
        let cod = data?.codigo_indicacao;
        // Não GERA código no suporte (seria escrita como admin); só usa o existente/uid.
        if (!cod && !suporte) {
          try {
            await supabase.rpc('gerar_codigo_indicacao', { p_id: user.id });
            const { data: p2 } = await supabase.from('perfis').select('codigo_indicacao').eq('id', user.id).maybeSingle();
            cod = p2?.codigo_indicacao;
          } catch (e) { console.warn('[membros] nao gerei o codigo de indicacao:', e?.message || e); }
        }
        setMeuCodigo(cod || ''); // sem código, o botão gera no clique; o id no lugar dele não dá comissão
      });
  }, [user?.id, role, alvoId, suporte]);

  // Catálogo: cursos, as aulas e os eBooks. Relê quando a aba volta (preço mudado no admin).
  useEffect(() => {
    let vivo = true;
    async function fetchData() {
      try {
        const { data: cs, error: errCs } = await supabase.from('cursos_admin')
          .select('id, titulo, subtitulo, descricao, cor, nivel, categoria, preco, gratuito, destaque, ordem, capa_url, planos_gratis, slug, tem_dossie')
          .eq('ativo', true).order('ordem');
        if (errCs) throw errCs;
        const ids = (cs || []).map((c) => c.id);
        let as = [];
        if (ids.length) {
          const { data, error } = await supabase.from('aulas_admin').select('id, curso_id').in('curso_id', ids).order('ordem');
          if (error) throw error;
          as = data || [];
        }
        // eBook ativo COM arquivo, ou estruturado (capítulos no banco, sem arquivo_url por desenho — 10/09).
        const cols = 'id, titulo, descricao, capa_url, gratuito, ativo, preco, comissao_pct, assinatura, planos_gratis, criado_em, colecao, edicao, paginas';
        const [{ data: esEstruturado, error: e1 }, { data: esComArquivo, error: e2 }] = await Promise.all([
          supabase.from('ebooks_admin').select(cols).eq('ativo', true).eq('tipo_conteudo', 'estruturado'),
          supabase.from('ebooks_admin').select(cols).eq('ativo', true).not('arquivo_url', 'is', null).neq('arquivo_url', ''),
        ]);
        if (e1 || e2) console.warn('[membros] eBooks ilegiveis:', (e1 || e2).message);
        const porId = new Map();
        for (const e of [...(esEstruturado || []), ...(esComArquivo || [])]) porId.set(e.id, e);
        if (!vivo) return;
        setCursos((cs || []).map((c) => {
          const aulasC = as.filter((a) => a.curso_id === c.id);
          return { ...c, aulaIds: aulasC.map((a) => a.id), aulas: aulasC.length };
        }));
        setEbooks([...porId.values()].sort((a, b) => new Date(b.criado_em) - new Date(a.criado_em)));
        setErroCatalogo((e1 && e2) ? 'Não consegui carregar os eBooks agora.' : '');
      } catch (e) {
        console.error('[membros] catalogo ilegivel:', e?.message || e);
        if (vivo) setErroCatalogo('Não consegui carregar seus cursos agora.');
      } finally { if (vivo) setCarregando(false); }
    }
    fetchData();
    const aoVoltar = () => { if (!document.hidden) fetchData(); };
    document.addEventListener('visibilitychange', aoVoltar);
    return () => { vivo = false; document.removeEventListener('visibilitychange', aoVoltar); };
  }, [tentativa]);

  // Compras avulsas (curso e eBook). Suporte = não sei (a RLS só mostra as compras do PRÓPRIO usuário, vazio sem erro).
  useEffect(() => {
    if (!user?.id || suporte) { setPosse(null); setBonus(new Set()); return; }
    supabase.from('compras_produtos').select('produto_tipo, produto_id, via_bonus').eq('user_id', user.id).in('produto_tipo', ['curso', 'ebook']).eq('status', 'ativo') // padrao-ok: o suporte sai na linha de cima (posse desconhecida); aqui o usuário é o próprio aluno
      .then(({ data, error }) => {
        if (error) { console.warn('[membros] compras ilegiveis:', error.message); setPosse(null); return; }
        const chaves = (linhas) => new Set(linhas.map((r) => `${r.produto_tipo}:${r.produto_id}`));
        setPosse(chaves(data || []));
        setBonus(chaves((data || []).filter((r) => r.via_bonus)));
      });
  }, [user?.id, suporte]);

  // Progresso das aulas (do aluno VISTO, no suporte).
  useEffect(() => {
    if (!user) return;
    supabase.from('aula_progresso').select('aula_id, concluida').eq('user_id', alvoId)
      .then(({ data, error }) => {
        if (error) { console.warn('[membros] progresso ilegivel:', error.message); setProgressoErro(true); return; }
        setProgressoErro(false);
        const map = {};
        (data || []).forEach((r) => { if (r.concluida) map[r.aula_id] = true; });
        setProgresso((prev) => ({ ...prev, ...map }));
      });
  }, [user, alvoId]);

  // Evolução da leitura dos eBooks ("continuar de onde parei").
  useEffect(() => {
    if (!user?.id) { setLeitura({}); return; }
    supabase.from('leitura_progresso').select('item_id, pct, pagina, total_paginas').eq('item_tipo', 'ebook')
      .then(({ data, error }) => {
        if (error) { console.warn('[membros] leitura dos eBooks ilegivel:', error.message); return; }
        const mapa = {};
        (data || []).forEach((r) => { mapa[r.item_id] = r; });
        setLeitura(mapa);
      });
  }, [user?.id]);

  const comPct = cursos.map((c) => {
    const feitas = c.aulaIds.filter((id) => progresso[id]).length;
    return { ...c, feitas, pct: c.aulas ? Math.round((feitas / c.aulas) * 100) : 0 };
  });
  const situacao = (c) => {
    if (cursoLiberadoPorPlano(c, plano) || posse?.has(`curso:${c.id}`)) return 'meu';
    return posse ? 'disponivel' : 'neutro';
  };
  const categorias = [...new Set(cursos.map((c) => c.categoria).filter(Boolean))];
  const filtrados = comPct.filter((c) => categoria === 'Todos' || c.categoria === categoria);
  // Bônus em seção própria (29/12, dono): quem compra a turma precisa VER que eles foram liberados.
  const ehBonus = (c) => bonus.has(`curso:${c.id}`);
  const meus = filtrados.filter((c) => situacao(c) !== 'disponivel' && !ehBonus(c));
  const meusBonus = filtrados.filter(ehBonus);
  const temEbookBonus = ebooks.some((e) => bonus.has(`ebook:${e.id}`));
  const disponiveis = filtrados.filter((c) => situacao(c) === 'disponivel');
  const continuar = progressoErro ? null
    : comPct.filter((c) => situacao(c) === 'meu' && c.pct > 0 && c.pct < 100).sort((a, b) => b.pct - a.pct)[0] || null;
  const destaque = progressoErro ? null : continuar || comPct.find((c) => situacao(c) === 'meu' && !ehBonus(c) && c.pct < 100 && Number(c.preco) > 0) || null;
  // Topo próprio (29/12, dono): imóvel aqui, foto do Tarcísio só na capa do curso — antes era a mesma em tudo.
  const bannerHero = destaque ? '/topo-area-membros.jpg' : null;
  const ehEquipe = ['admin', 'analista', 'consultor', 'advogado'].includes(plano);
  const rotuloPlano = ehEquipe ? 'Equipe BidPro' : PLANOS[plano]?.nome ? `Plano ${PLANOS[plano].nome}` : null;
  const primeiroNome = String(nome || '').trim().split(/\s+/)[0];
  const preco = (v) => `R$ ${Number(v).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  const totalAulas = cursos.reduce((n, c) => n + c.aulas, 0);

  const secaoTitulo = (t, sub) => (
    <div style={{ margin: '34px 0 14px' }}>
      <h2 style={{ margin: 0, fontSize: 20, fontWeight: 900, color: '#fff' }}>{t}</h2>
      {sub && <div style={{ fontSize: 13, color: V.textoSuave, marginTop: 3 }}>{sub}</div>}
    </div>
  );

  // Card de curso. Até 3 itens: horizontal e largo (2 cursos não viram buraco numa grade de 5); 4 ou mais: grade.
  const CardCurso = ({ c, largo }) => {
    const sit = situacao(c);
    const abrir = () => (sit === 'disponivel' ? nav(`/p/curso/${c.id}`, { state: { pagina: true } }) : nav(`/membros/curso/${c.id}`));
    const cta = sit === 'disponivel' ? 'Conhecer o curso'
      : sit === 'neutro' ? 'Abrir curso'
        : progressoErro ? 'Abrir curso' : c.pct >= 100 ? 'Rever o curso' : c.pct > 0 ? `Continuar · ${c.pct}%` : 'Começar';
    // Sem o tempo de vídeo (dono, 29/12): o cartão apresenta o curso, e os minutos geravam dúvida sobre o entregável.
    const meta = `${c.aulas} ${c.aulas === 1 ? 'aula' : 'aulas'}`;
    return (
      <div onClick={abrir} className="mb-card"
        style={{ display: 'flex', flexDirection: largo ? 'row' : 'column', background: V.vidro, border: `1px solid ${V.vidroBorda}`, borderRadius: 16, overflow: 'hidden', cursor: 'pointer', transition: 'transform .18s, box-shadow .18s' }}>
        <div className={largo ? 'mb-capa-larga' : undefined} style={{ width: largo ? 320 : '100%', flexShrink: 0 }}>
          <CapaCurso curso={c} preencher proporcao="16/9" raio={0} legenda={c.capa_url ? null : c.categoria} />
        </div>
        <div style={{ padding: largo ? '18px 22px' : '14px 16px', display: 'flex', flexDirection: 'column', gap: 6, flex: 1, minWidth: 0 }}>
          {ehBonus(c) && <div style={{ alignSelf: 'flex-start', fontSize: 11.5, fontWeight: 800, color: '#0b1220', background: '#34d399', borderRadius: 6, padding: '3px 9px' }}>Bônus liberado</div>}
          {c.nivel && <div style={{ fontSize: 11, fontWeight: 800, color: V.dourado, textTransform: 'uppercase', letterSpacing: 1 }}>{c.nivel}</div>}
          <div style={{ fontSize: largo ? 18 : 15, fontWeight: 900, color: '#fff', lineHeight: 1.3 }}>{c.titulo}</div>
          {c.subtitulo && <div style={{ fontSize: 13, color: V.textoSuave, lineHeight: 1.5, display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical', overflow: 'hidden' }}>{c.subtitulo}</div>}
          <div style={{ fontSize: 12, color: V.textoSuave }}>{meta}</div>
          {sit === 'meu' && !progressoErro && c.feitas > 0 && (
            <div style={{ height: 4, background: 'rgba(255,255,255,0.12)', borderRadius: 3, overflow: 'hidden', maxWidth: 320 }}>
              <div style={{ height: 4, width: `${c.pct}%`, background: c.pct >= 100 ? '#34d399' : V.dourado }} />
            </div>
          )}
          <div style={{ marginTop: 'auto', paddingTop: 8, display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
            {sit === 'disponivel' && <span style={{ fontSize: 16, fontWeight: 900, color: '#fff' }}>{Number(c.preco) > 0 ? preco(c.preco) : 'Grátis'}</span>}
            {sit === 'meu' && !progressoErro && c.pct >= 100 && <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4, fontSize: 12, fontWeight: 800, color: '#34d399' }}><CheckCircle2 size={14} /> Concluído</span>}
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, padding: '8px 14px', borderRadius: 9, fontSize: 13, fontWeight: 800,
              background: sit === 'disponivel' ? 'rgba(255,255,255,0.12)' : '#fff', color: sit === 'disponivel' ? '#fff' : '#0b1220' }}>
              {sit !== 'disponivel' && <Play size={13} fill="#0b1220" />} {cta}
            </span>
          </div>
        </div>
      </div>
    );
  };
  const Lista = ({ itens }) => {
    if (itens.length <= 3) return <div style={{ display: 'flex', flexDirection: 'column', gap: 14, maxWidth: 900 }}>{itens.map((c) => <CardCurso key={c.id} c={c} largo />)}</div>;
    return <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(280px, 1fr))', gap: 16 }}>{itens.map((c) => <CardCurso key={c.id} c={c} />)}</div>;
  };

  const vendaveis = [...cursos.filter((c) => Number(c.preco) > 0).map((c) => ({ tipo: 'curso', id: c.id, nome: c.titulo })),
    ...ebooks.filter((e) => Number(e.preco) > 0 && !soBonus(e)).map((e) => ({ tipo: 'ebook', id: e.id, nome: e.titulo }))];

  return (
    <div style={{ background: V.fundo, minHeight: 'calc(100vh - 64px)', color: V.texto, paddingBottom: 56 }}>
      <style>{`
        .mb-card:hover{ transform:translateY(-2px); box-shadow:0 14px 34px rgba(0,0,0,.45); }
        @media (max-width:700px){ .mb-card{ flex-direction:column !important; } .mb-capa-larga{ width:100% !important; }
          .mb-hero-txt{ padding:26px 18px !important; } .mb-hero-titulo{ font-size:25px !important; } .mb-pad{ padding:0 14px !important; }
          .mb-hero{ flex-direction:column; align-items:stretch !important; } .mb-hero-img{ position:static !important; height:auto !important; } .mb-hero-sombra{ display:none; } }
      `}</style>

      {/* HERO: o curso em andamento (ou o próximo a começar) com o banner dele; sem nenhum, só a saudação */}
      <section className="mb-hero" style={{ position: 'relative', minHeight: bannerHero ? 340 : 200, display: 'flex', alignItems: 'flex-end', overflow: 'hidden', background: `linear-gradient(135deg, ${V.fundo} 0%, ${V.fundo2} 100%)` }}>
        {/* Ancorado no TOPO e com largura máxima (29/12): centralizado e esticado na tela toda, o corte pegava a foto nos olhos. */}
        {bannerHero && <picture><source media="(min-width:701px)" srcSet={'/topo-area-membros-largo.jpg'} /><img className="mb-hero-img" src={bannerHero} alt="" aria-hidden style={{ position: 'absolute', top: 0, right: 0, width: '100%', maxWidth: 1280, height: '100%', objectFit: 'cover', objectPosition: 'right top' }} /></picture>}
        {bannerHero && <div className="mb-hero-sombra" aria-hidden style={{ position: 'absolute', inset: 0, background: `linear-gradient(90deg, ${V.fundo} 0%, ${V.fundo} 50%, ${V.fundo}b3 63%, ${V.fundo}00 85%), linear-gradient(0deg, ${V.fundo} 0%, transparent 45%)` }} />}
        <div className="mb-hero-txt" style={{ position: 'relative', maxWidth: 1200, width: '100%', margin: '0 auto', padding: '34px 28px 30px', boxSizing: 'border-box' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap', marginBottom: 12 }}>
            <span style={{ fontSize: 12, fontWeight: 800, color: V.dourado, textTransform: 'uppercase', letterSpacing: 1.6 }}>Área de Membros</span>
            {rotuloPlano && <span style={{ fontSize: 11.5, fontWeight: 700, color: V.texto, background: V.vidro, border: `1px solid ${V.vidroBorda}`, borderRadius: 20, padding: '3px 10px' }}>{rotuloPlano}</span>}
          </div>
          <h1 className="mb-hero-titulo" style={{ margin: '0 0 6px', fontSize: 30, fontWeight: 900, color: '#fff', lineHeight: 1.2 }}>
            {primeiroNome ? `Olá, ${primeiroNome}. Seus treinamentos` : 'Seus treinamentos'}
          </h1>
          <div style={{ fontSize: 13.5, color: V.textoSuave, marginBottom: destaque ? 18 : 0 }}>
            {carregando || erroCatalogo ? 'BidPro Brasil' : [`${cursos.length} ${cursos.length === 1 ? 'curso' : 'cursos'}`, `${totalAulas} aulas`, ebooks.length ? `${ebooks.length} eBooks` : null].filter(Boolean).join(' · ')}
          </div>
          {destaque && (
            <div style={{ maxWidth: 520 }}>
              <div style={{ fontSize: 12, fontWeight: 800, color: V.dourado, textTransform: 'uppercase', letterSpacing: 1.2, marginBottom: 4 }}>{continuar ? 'Continue de onde parou' : 'Comece por aqui'}</div>
              <div style={{ fontSize: 20, fontWeight: 900, color: '#fff', marginBottom: 8 }}>{destaque.titulo}</div>
              {continuar && (
                <div style={{ maxWidth: 340, marginBottom: 14 }}>
                  <div style={{ height: 5, background: 'rgba(255,255,255,0.15)', borderRadius: 4, overflow: 'hidden' }}>
                    <div style={{ height: 5, width: `${continuar.pct}%`, background: V.dourado }} />
                  </div>
                  <div style={{ fontSize: 12, color: V.textoSuave, marginTop: 5 }}>{continuar.feitas} de {continuar.aulas} aulas · {continuar.pct}%</div>
                </div>
              )}
              <button onClick={() => nav(`/membros/curso/${destaque.id}`)}
                style={{ display: 'inline-flex', alignItems: 'center', gap: 8, padding: '12px 22px', background: '#fff', color: '#0b1220', border: 'none', borderRadius: 10, fontWeight: 900, fontSize: 14.5, cursor: 'pointer' }}>
                <Play size={17} fill="#0b1220" /> {continuar ? 'Continuar' : 'Começar'}
              </button>
            </div>
          )}
        </div>
      </section>

      <div className="mb-pad" style={{ maxWidth: 1200, margin: '0 auto', padding: '0 28px', boxSizing: 'border-box' }}>
        {erroCatalogo && (
          <div style={{ marginTop: 22, display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap', background: 'rgba(239,68,68,0.12)', border: '1px solid rgba(239,68,68,0.35)', borderRadius: 12, padding: '12px 14px', fontSize: 13.5, color: '#fecaca', fontWeight: 600 }}>
            {erroCatalogo}
            <button onClick={() => { setCarregando(true); setTentativa((t) => t + 1); }} style={{ background: '#fff', color: '#991b1b', border: 'none', borderRadius: 8, padding: '6px 12px', fontWeight: 800, fontSize: 12.5, cursor: 'pointer' }}>Tentar de novo</button>
          </div>
        )}
        {progressoErro && (
          <div style={{ marginTop: 14, fontSize: 12.5, color: V.textoSuave }}>Seu progresso está indisponível agora. Os cursos continuam liberados.</div>
        )}
        {carregando && <div style={{ marginTop: 30, color: V.textoSuave, fontSize: 14 }}>Carregando seus treinamentos…</div>}

        {!carregando && categorias.length >= 2 && (
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginTop: 24 }}>
            {['Todos', ...categorias].map((cat) => (
              <button key={cat} onClick={() => setCategoria(cat)}
                style={{ padding: '7px 14px', borderRadius: 20, fontSize: 12.5, fontWeight: 700, cursor: 'pointer', border: `1px solid ${V.vidroBorda}`, background: categoria === cat ? '#fff' : 'transparent', color: categoria === cat ? '#0b1220' : V.texto }}>
                {cat}
              </button>
            ))}
          </div>
        )}

        {user?.id && <div style={{ marginTop: 22 }}><MinhasNotas userId={user.id} /></div>}
        {!carregando && meus.length > 0 && (<>{secaoTitulo('Meus cursos')}<Lista itens={meus} /></>)}
        {!carregando && meusBonus.length > 0 && (<>{secaoTitulo('Seus bônus liberados', `Vieram com a sua compra: é só abrir e assistir.${temEbookBonus ? ' Os livros e o guia do bônus estão em eBooks e materiais, mais abaixo.' : ''}`)}<Lista itens={meusBonus} /></>)}
        {!carregando && disponiveis.length > 0 && (<>{secaoTitulo('Disponíveis para você', 'Treinamentos que você ainda não tem')}<Lista itens={disponiveis} /></>)}
        {!carregando && !erroCatalogo && !cursos.length && (
          <div style={{ marginTop: 30, color: V.textoSuave, fontSize: 14 }}>Nenhum curso publicado ainda.</div>
        )}
        {!carregando && plano === 'explorador' && (
          <button onClick={() => nav('/planos')}
            style={{ marginTop: 22, display: 'inline-flex', alignItems: 'center', gap: 8, padding: '10px 18px', background: 'rgba(255,255,255,0.08)', color: '#fff', border: `1px solid ${V.vidroBorda}`, borderRadius: 10, fontWeight: 800, fontSize: 13.5, cursor: 'pointer' }}>
            <Crown size={15} color={V.dourado} /> Ver os planos do BidPro <ChevronRight size={15} />
          </button>
        )}

        {/* eBooks — capa retrato (livro é retrato) */}
        {[
          ['Revista BidPro', 'Uma edição por mês sobre leilão de imóveis e de veículos. Inclusa no valor do Investidor Pro.', ebooks.filter((e) => e.colecao === 'revista').sort((a, b) => b.edicao - a.edicao)],
          ['eBooks e materiais', '', ebooks.filter((e) => e.colecao !== 'revista' && (!soBonus(e) || bonus.has(`ebook:${e.id}`) || posse?.has(`ebook:${e.id}`) || ebookLiberadoPorPlano(e, plano)))],
        ].filter(([, , lista]) => lista.length > 0).map(([tituloSecao, sub, lista]) => (
          <React.Fragment key={tituloSecao}>
            {secaoTitulo(tituloSecao, sub)}
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(180px, 1fr))', gap: 18 }}>
              {lista.map((eb) => {
                // Quem já tem não vê preço: bônus, comprado ou incluso no plano. A equipe segue vendo o preço de venda.
                const chave = `ebook:${eb.id}`;
                const ac = bonus.has(chave) ? { txt: 'Bônus liberado' } : posse?.has(chave) ? { txt: 'Liberado' }
                  : !ehEquipe && Number(eb.preco) > 0 && ebookLiberadoPorPlano(eb, plano) ? { txt: 'Incluso no seu plano' } : acessoMaterial(eb, plano);
                // Não tem o livro → página de venda. Posse desconhecida → a tela do livro decide.
                const aVenda = !!posse && !ebookLiberadoPorPlano(eb, plano) && !posse.has(`ebook:${eb.id}`);
                const lp = leitura[eb.id];
                const pctLido = Math.min(100, Math.max(0, Number(lp?.pct) || 0));
                return (
                  <div key={eb.id} onClick={() => (aVenda ? nav(`/p/ebook/${eb.id}`, { state: { pagina: true } }) : nav(`/membros/ebook/${eb.id}`))} className="mb-card"
                    style={{ background: V.vidro, border: `1px solid ${V.vidroBorda}`, borderRadius: 14, overflow: 'hidden', cursor: 'pointer', display: 'flex', flexDirection: 'column', transition: 'transform .18s, box-shadow .18s' }}>
                    <div style={{ padding: '16px 16px 10px', display: 'flex', justifyContent: 'center' }}>
                      <div style={{ width: '72%', position: 'relative', aspectRatio: '2/3', borderRadius: 6, overflow: 'hidden', boxShadow: '0 8px 20px rgba(0,0,0,0.45)' }}>
                        <EbookCapa capa={eb.capa_url} titulo={eb.titulo} />
                      </div>
                    </div>
                    <div style={{ padding: '0 14px 14px', display: 'flex', flexDirection: 'column', gap: 5, flex: 1 }}>
                      <div style={{ fontWeight: 800, fontSize: 13.5, color: '#fff', lineHeight: 1.35, display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical', overflow: 'hidden', minHeight: 36 }}>{eb.titulo}</div>
                      <div style={{ fontSize: 11.5, color: V.textoSuave }}>BidPro Brasil</div>
                      {lp && pctLido > 0 && (
                        <div style={{ marginTop: 4 }}>
                          <div style={{ height: 3, borderRadius: 2, background: 'rgba(255,255,255,0.12)', overflow: 'hidden' }}>
                            <div style={{ height: '100%', width: `${pctLido}%`, background: pctLido >= 100 ? '#34d399' : V.dourado }} />
                          </div>
                          <div style={{ fontSize: 10.5, color: V.textoSuave, marginTop: 3, fontWeight: 700 }}>
                            {pctLido >= 100 ? 'Leitura concluída' : `${pctLido}% lido · pág. ${lp.pagina}${lp.total_paginas ? ` de ${lp.total_paginas}` : ''}`}
                          </div>
                        </div>
                      )}
                      <div style={{ marginTop: 'auto', display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, paddingTop: 8 }}>
                        <span style={{ fontSize: 12.5, fontWeight: 900, color: ac.txt.startsWith('R$') ? '#fff' : '#34d399' }}>{ac.txt}</span>
                        <span style={{ fontSize: 11.5, fontWeight: 800, color: '#0b1220', background: V.dourado, padding: '3px 9px', borderRadius: 6, whiteSpace: 'nowrap' }}>
                          {aVenda ? 'Conhecer' : pctLido > 0 && pctLido < 100 ? 'Continuar' : 'Ler'}
                        </span>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          </React.Fragment>
        ))}

        {/* PARCEIRO: links de venda fora dos cards de estudo */}
        {ehParceiro && vendaveis.length > 0 && (
          <div style={{ marginTop: 40, background: V.vidro, border: `1px solid ${V.vidroBorda}`, borderRadius: 16, padding: '16px 20px 6px' }}>
            <div style={{ fontSize: 15, fontWeight: 900, color: '#fff' }}>Seus links de indicação</div>
            <div style={{ fontSize: 12.5, color: V.textoSuave, margin: '3px 0 8px' }}>A página de venda apresenta o produto inteiro; o checkout direto abre no pagamento, para quem já decidiu. Os dois levam o seu código.</div>
            {vendaveis.map((v) => (
              <div key={`${v.tipo}-${v.id}`} style={{ display: 'flex', alignItems: 'center', gap: '10px 16px', flexWrap: 'wrap', padding: '12px 0', borderTop: `1px solid ${V.vidroBorda}` }}>
                <span style={{ flex: '1 1 220px', minWidth: 0, fontSize: 13.5, fontWeight: 700, color: V.texto, lineHeight: 1.4 }}>
                  <span style={{ color: V.textoSuave, fontWeight: 500 }}>{v.tipo === 'curso' ? 'Curso' : 'eBook'} · </span>{v.nome}
                </span>
                <LinksVendaParceiro tipo={v.tipo} id={v.id} nome={v.nome} codigo={meuCodigo} escuro style={{ flex: '1 1 260px', maxWidth: 320 }} />
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
