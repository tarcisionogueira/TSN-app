// ÁREA DO ALUNO, ESTILO NETFLIX (11/12, dono): "uma tela para venda e uma tela para quem vai assistir".
// 19/12 (arena, dono: "parece desorganizado, como se faltasse algo"): uma fileira por dia com UM card deixava a tela
// quase vazia e escondia os outros dias abaixo da dobra. Agora é uma EMENTA vertical por dia (todas as aulas à vista,
// com descrição e duração) e, ao lado, "O que você sai sabendo" e "Quem ensina", lidos do mesmo texto da página de
// venda (`conteudoVenda`). Curso sem esse texto não mostra os blocos: nada é inventado.
// Não há preço nem botão de compra aqui — quem não comprou é mandado para a página de venda.
import React from 'react';
import { Play, Lock, CheckCircle2, ChevronLeft, ChevronDown, ChevronUp, BookOpen, Check } from 'lucide-react';
import { VITRINE as V, bannerDoCurso, conteudoVenda, totalDuracao, formatarDuracaoTotal } from '../utils/vitrineCurso';

// Versão larga e baixa do banner para o topo no computador: no banner 16:9 o rosto era cortado nos olhos (29/12).
const TOPO_LARGO = { ppa7d: '/topo-curso-ppa7d.jpg' };

export default function VitrineAluno({
  curso, todasLicoes, progresso, pct, concluidas, proxima, podeAssistir, abreQuando,
  onAssistir, onDossie, onVoltar, progressoErro = false,
}) {
  const banner = bannerDoCurso(curso);
  const cv = conteudoVenda(curso);
  const numero = (lic) => todasLicoes.findIndex((l) => l.id === lic.id) + 1;
  const comecou = concluidas > 0 && !progressoErro;
  const duracao = formatarDuracaoTotal(totalDuracao(todasLicoes));
  const nDias = curso.modulos.length;

  // Abertos: módulo com aula liberada ainda não assistida e o da próxima aula. Assistido por inteiro ou ainda
  // fechado por data começa recolhido (o aluno abre se quiser). Uma aula liberada e pendente nunca fica escondida.
  const abertoPadrao = React.useMemo(() => Object.fromEntries(curso.modulos.map((m, i) => [i,
    m.licoes.some((l) => l.id === proxima?.id) || (!m.bloqueado && m.licoes.some((l) => !progresso[l.id] && podeAssistir(l)))])),
  // eslint-disable-next-line react-hooks/exhaustive-deps
  [curso.id, proxima?.id]);
  const [abertos, setAbertos] = React.useState(abertoPadrao);
  React.useEffect(() => { setAbertos(abertoPadrao); }, [abertoPadrao]);
  const nenhumAberto = !Object.values(abertos).some(Boolean);

  const bloco = { background: V.vidro, border: `1px solid ${V.vidroBorda}`, borderRadius: 16, padding: '18px 20px' };
  const tituloBloco = { margin: '0 0 12px', fontSize: 13, fontWeight: 800, color: V.dourado, textTransform: 'uppercase', letterSpacing: 1.2 };

  return (
    <div style={{ background: V.fundo, minHeight: 'calc(100vh - 64px)', color: V.texto, paddingBottom: 56 }}>
      <style>{`
        .vit-corpo{ display:grid; grid-template-columns:minmax(0,1fr) 340px; gap:22px; align-items:start; }
        .vit-aula:not([disabled]):hover{ background:rgba(255,255,255,0.07) !important; }
        .vit-aula:not([disabled]):hover .vit-play{ background:${V.dourado} !important; }
        @media (max-width:1000px){ .vit-corpo{ grid-template-columns:minmax(0,1fr); } }
        @media (max-width:700px){ .vit-hero-txt{ padding:22px 18px !important; } .vit-hero-titulo{ font-size:24px !important; }
          .vit-thumb{ width:112px !important; } .vit-pad{ padding:8px 14px 0 !important; }
          .vit-hero{ flex-direction:column; align-items:stretch !important; } .vit-hero-img{ position:static !important; height:auto !important; } .vit-hero-sombra{ display:none; } }
      `}</style>

      {/* HERO: banner do curso com o texto sobre um degradê à esquerda */}
      <section className="vit-hero" style={{ position: 'relative', minHeight: 360, display: 'flex', alignItems: 'flex-end', overflow: 'hidden' }}>
        {/* Ancorado no TOPO e com largura máxima (29/12): centralizado e esticado na tela toda, o corte pegava a foto nos olhos. */}
        {banner && <picture><source media="(min-width:701px)" srcSet={TOPO_LARGO[curso?.slug] || banner} /><img className="vit-hero-img" src={banner} alt="" aria-hidden style={{ position: 'absolute', top: 0, right: 0, width: '100%', maxWidth: 1280, height: '100%', objectFit: 'cover', objectPosition: 'right top' }} /></picture>}
        <div className="vit-hero-sombra" aria-hidden style={{ position: 'absolute', inset: 0, background: `linear-gradient(90deg, ${V.fundo} 0%, ${V.fundo} 52%, ${V.fundo}b3 64%, ${V.fundo}00 85%), linear-gradient(0deg, ${V.fundo} 0%, transparent 40%)` }} />
        <div className="vit-hero-txt" style={{ position: 'relative', maxWidth: 1200, width: '100%', margin: '0 auto', padding: '36px 28px 30px', boxSizing: 'border-box' }}>
          <button onClick={onVoltar}
            style={{ display: 'flex', alignItems: 'center', gap: 4, background: 'none', border: 'none', color: V.textoSuave, fontSize: 13, fontWeight: 700, cursor: 'pointer', padding: 0, marginBottom: 18 }}>
            <ChevronLeft size={15} /> Meus treinamentos
          </button>
          <div style={{ fontSize: 12, fontWeight: 800, color: V.dourado, textTransform: 'uppercase', letterSpacing: 1.6, marginBottom: 8 }}>
            {comecou ? 'Continue de onde parou' : (cv?.selo || 'Seu treinamento')}
          </div>
          <h1 className="vit-hero-titulo" style={{ margin: '0 0 8px', fontSize: 34, fontWeight: 900, color: '#fff', lineHeight: 1.15, maxWidth: 560 }}>{curso.titulo}</h1>
          {curso.subtitulo && <p style={{ margin: '0 0 10px', fontSize: 14.5, color: V.textoSuave, maxWidth: 520 }}>{curso.subtitulo}</p>}
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', fontSize: 12.5, color: V.texto, fontWeight: 700, marginBottom: 14 }}>
            <span>{todasLicoes.length} {todasLicoes.length === 1 ? 'aula' : 'aulas'}</span>
            {nDias > 1 && <><span style={{ color: V.textoSuave }}>·</span><span>{nDias} {/^dia\b/i.test(curso.modulos[0]?.titulo || '') ? 'dias' : 'módulos'}</span></>}
            {duracao && <><span style={{ color: V.textoSuave }}>·</span><span>{duracao} de vídeo</span></>}
            {cv?.instrutor && <><span style={{ color: V.textoSuave }}>·</span><span>com {cv.instrutor}</span></>}
          </div>

          <div style={{ maxWidth: 360, marginBottom: 18 }}>
            {progressoErro ? (
              <div style={{ fontSize: 12, color: V.textoSuave }}>Seu progresso está indisponível agora. As aulas continuam liberadas.</div>
            ) : (
              <>
                <div style={{ height: 5, background: 'rgba(255,255,255,0.15)', borderRadius: 4, overflow: 'hidden' }}>
                  <div style={{ height: 5, width: `${pct}%`, background: V.dourado, borderRadius: 4, transition: 'width .4s' }} />
                </div>
                <div style={{ fontSize: 12, color: V.textoSuave, marginTop: 6 }}>
                  {concluidas} de {todasLicoes.length} {todasLicoes.length === 1 ? 'aula concluída' : 'aulas concluídas'} · {pct}%
                </div>
              </>
            )}
          </div>

          <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
            {proxima && (
              <button onClick={() => onAssistir(proxima)}
                style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '13px 22px', background: '#fff', color: '#0b1220', border: 'none', borderRadius: 10, fontWeight: 900, fontSize: 15, cursor: 'pointer' }}>
                <Play size={18} fill="#0b1220" /> {progressoErro ? 'Assistir' : comecou ? 'Continuar' : 'Começar'}: Aula {numero(proxima)}
              </button>
            )}
            {curso.tem_dossie && (
              <button onClick={onDossie}
                style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '13px 20px', background: 'rgba(255,255,255,0.12)', color: '#fff', border: `1px solid ${V.vidroBorda}`, borderRadius: 10, fontWeight: 800, fontSize: 14, cursor: 'pointer' }}>
                <BookOpen size={17} /> Meu Dossiê
              </button>
            )}
          </div>
        </div>
      </section>

      <div className="vit-pad" style={{ maxWidth: 1200, margin: '0 auto', padding: '8px 28px 0', boxSizing: 'border-box' }}>
        <div className="vit-corpo">
          {/* EMENTA: uma seção por dia/módulo, com todas as aulas à vista */}
          <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
            <div style={{ display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', gap: 10 }}>
              <h2 style={{ margin: 0, fontSize: 19, fontWeight: 900, color: '#fff' }}>Conteúdo do curso</h2>
              <button onClick={() => setAbertos(Object.fromEntries(curso.modulos.map((_, i) => [i, nenhumAberto])))}
                style={{ background: 'none', border: 'none', color: V.textoSuave, fontSize: 12.5, fontWeight: 700, cursor: 'pointer', padding: 0 }}>
                {nenhumAberto ? 'Abrir todos' : 'Recolher todos'}
              </button>
            </div>
            {curso.modulos.map((mod, mi) => {
              const feitas = mod.licoes.filter((l) => progresso[l.id]).length;
              const aberto = !!abertos[mi];
              const durMod = formatarDuracaoTotal(totalDuracao(mod.licoes));
              return (
                <section key={mod.titulo} style={{ border: `1px solid ${V.vidroBorda}`, borderRadius: 14, overflow: 'hidden', background: 'rgba(255,255,255,0.03)' }}>
                  <button onClick={() => setAbertos((a) => ({ ...a, [mi]: !a[mi] }))}
                    style={{ width: '100%', display: 'flex', alignItems: 'center', gap: 10, padding: '14px 16px', background: 'rgba(255,255,255,0.04)', border: 'none', color: '#fff', cursor: 'pointer', textAlign: 'left', fontFamily: 'inherit' }}>
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <div style={{ fontSize: 15.5, fontWeight: 800 }}>{mod.titulo}</div>
                      <div style={{ fontSize: 12, color: V.textoSuave, marginTop: 2 }}>
                        {mod.licoes.length} {mod.licoes.length === 1 ? 'aula' : 'aulas'}{durMod ? ` · ${durMod}` : ''}
                        {!progressoErro && feitas > 0 ? ` · ${feitas === mod.licoes.length ? 'concluído' : `${feitas} assistida${feitas > 1 ? 's' : ''}`}` : ''}
                      </div>
                    </div>
                    {mod.bloqueado && (
                      <span style={{ fontSize: 11.5, fontWeight: 800, color: '#111', background: V.dourado, borderRadius: 20, padding: '3px 10px', whiteSpace: 'nowrap' }}>abre {abreQuando(mod.abreEm)}</span>
                    )}
                    {!progressoErro && feitas === mod.licoes.length && mod.licoes.length > 0 && <CheckCircle2 size={18} color="#34d399" />}
                    {aberto ? <ChevronUp size={18} color={V.textoSuave} /> : <ChevronDown size={18} color={V.textoSuave} />}
                  </button>
                  {aberto && mod.licoes.map((lic) => {
                    const feita = !progressoErro && !!progresso[lic.id];
                    const pode = !mod.bloqueado && podeAssistir(lic);
                    const desc = String(lic.descricao || '').trim();
                    return (
                      <button key={lic.id} className="vit-aula" disabled={!pode} onClick={() => onAssistir(lic)}
                        style={{ width: '100%', display: 'flex', gap: 14, alignItems: 'center', padding: '12px 16px', background: 'transparent', border: 'none', borderTop: `1px solid ${V.vidroBorda}`, color: '#fff', cursor: pode ? 'pointer' : 'default', textAlign: 'left', fontFamily: 'inherit', opacity: pode ? 1 : 0.6, transition: 'background .15s' }}>
                        <div className="vit-thumb" style={{ position: 'relative', width: 156, flexShrink: 0, aspectRatio: '16 / 9', borderRadius: 8, overflow: 'hidden', background: `linear-gradient(135deg, ${V.fundo2}, ${V.azulVideo})` }}>
                          {banner && <img src={banner} alt="" aria-hidden style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', objectFit: 'cover', objectPosition: 'right center', filter: 'brightness(0.35)' }} />}
                          <span style={{ position: 'absolute', left: 8, bottom: 2, fontSize: 38, fontWeight: 900, lineHeight: 1, color: 'transparent', WebkitTextStroke: `1.5px ${V.dourado}` }}>{numero(lic)}</span>
                          <span className="vit-play" style={{ position: 'absolute', top: '50%', left: '50%', transform: 'translate(-50%,-50%)', width: 34, height: 34, borderRadius: '50%', background: 'rgba(255,255,255,0.18)', border: '1px solid rgba(255,255,255,0.35)', display: 'flex', alignItems: 'center', justifyContent: 'center', transition: 'background .15s' }}>
                            {pode ? <Play size={15} fill="#fff" color="#fff" /> : <Lock size={14} color="#fff" />}
                          </span>
                          {feita && <span style={{ position: 'absolute', left: 0, right: 0, bottom: 0, height: 3, background: V.dourado }} />}
                        </div>
                        <div style={{ flex: 1, minWidth: 0 }}>
                          <div style={{ fontSize: 14.5, fontWeight: 800, lineHeight: 1.35 }}>{lic.titulo}</div>
                          {desc && <div style={{ fontSize: 12.5, color: V.textoSuave, lineHeight: 1.5, marginTop: 3, display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical', overflow: 'hidden' }}>{desc}</div>}
                          <div style={{ display: 'flex', gap: 10, alignItems: 'center', fontSize: 11.5, color: V.textoSuave, marginTop: 5, flexWrap: 'wrap' }}>
                            {lic.duracao && <span>{lic.duracao}</span>}
                            {feita
                              ? <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4, color: '#34d399', fontWeight: 800 }}><CheckCircle2 size={12} /> Assistida</span>
                              : mod.bloqueado ? <span>Abre {abreQuando(mod.abreEm)}</span>
                                : !pode ? <span>Bloqueada</span>
                                  : lic.id === proxima?.id ? <span style={{ color: V.dourado, fontWeight: 800 }}>Próxima aula</span> : null}
                          </div>
                        </div>
                      </button>
                    );
                  })}
                </section>
              );
            })}
          </div>

          {/* CREDIBILIDADE: só com o texto que o dono escreveu para a página de venda */}
          {cv && (
            <aside style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
              {cv.jornada?.aprende?.length > 0 && (
                <div style={bloco}>
                  <h3 style={tituloBloco}>O que você sai sabendo</h3>
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 9 }}>
                    {cv.jornada.aprende.map((t) => (
                      <div key={t} style={{ display: 'flex', gap: 9, fontSize: 13, lineHeight: 1.45, color: V.texto }}>
                        <Check size={15} color={V.dourado} style={{ flexShrink: 0, marginTop: 2 }} /> {t}
                      </div>
                    ))}
                  </div>
                </div>
              )}
              {cv.instrutor && (
                <div style={bloco}>
                  <h3 style={tituloBloco}>Quem ensina</h3>
                  <div style={{ fontSize: 16, fontWeight: 900, color: '#fff' }}>{cv.instrutor}</div>
                  {cv.bio && <p style={{ margin: '6px 0 0', fontSize: 12.5, lineHeight: 1.6, color: V.textoSuave }}>{cv.bio}</p>}
                  {cv.numeros?.length > 0 && (
                    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: 10, marginTop: 14 }}>
                      {cv.numeros.map((n) => (
                        <div key={n.n} style={{ background: 'rgba(255,255,255,0.05)', borderRadius: 10, padding: '10px 12px' }}>
                          <div style={{ fontSize: 17, fontWeight: 900, color: V.dourado }}>{n.n}</div>
                          <div style={{ fontSize: 11.5, color: V.textoSuave, lineHeight: 1.35, marginTop: 2 }}>{n.d}</div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </aside>
          )}
        </div>
      </div>
    </div>
  );
}
