// ÁREA DO ALUNO, ESTILO NETFLIX (11/12, dono): "uma tela para venda e uma tela para quem vai assistir".
// É a primeira coisa que o aluno vê ao abrir o curso: o banner com "continuar de onde parou" e uma
// fileira de aulas por dia. Clicar numa aula abre o player (a tela de aula que já existia em Curso.jsx).
// Não há preço nem botão de compra aqui — quem não comprou é mandado para a página de venda.
import React from 'react';
import { Play, Lock, CheckCircle2, ChevronLeft, BookOpen } from 'lucide-react';
import { VITRINE as V, bannerDoCurso } from '../utils/vitrineCurso';

export default function VitrineAluno({
  curso, todasLicoes, progresso, pct, concluidas, proxima, podeAssistir, abreQuando,
  onAssistir, onDossie, onVoltar,
}) {
  const banner = bannerDoCurso(curso);
  const numero = (lic) => todasLicoes.findIndex((l) => l.id === lic.id) + 1;
  const comecou = concluidas > 0;

  return (
    <div style={{ background: V.fundo, minHeight: 'calc(100vh - 64px)', color: V.texto, paddingBottom: 48 }}>
      <style>{`
        .vit-fileira{ display:flex; gap:14px; overflow-x:auto; padding:4px 2px 14px; scroll-snap-type:x mandatory; scrollbar-width:thin; }
        .vit-card{ flex:0 0 280px; scroll-snap-align:start; transition:transform .18s, box-shadow .18s; }
        .vit-card:not([disabled]):hover{ transform:translateY(-3px) scale(1.02); box-shadow:0 14px 34px rgba(0,0,0,.5); }
        @media (max-width:700px){ .vit-card{ flex-basis:230px; } .vit-hero-txt{ padding:22px 18px !important; } .vit-hero-titulo{ font-size:24px !important; } }
      `}</style>

      {/* HERO: banner do curso com o texto sobre um degradê à esquerda */}
      <section style={{ position: 'relative', minHeight: 380, display: 'flex', alignItems: 'flex-end', overflow: 'hidden' }}>
        {banner && <img src={banner} alt="" aria-hidden style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', objectFit: 'cover', objectPosition: 'right center' }} />}
        <div aria-hidden style={{ position: 'absolute', inset: 0, background: `linear-gradient(90deg, ${V.fundo} 0%, ${V.fundo} 52%, ${V.fundo}b3 64%, ${V.fundo}00 85%), linear-gradient(0deg, ${V.fundo} 0%, transparent 45%)` }} />
        <div className="vit-hero-txt" style={{ position: 'relative', maxWidth: 1200, width: '100%', margin: '0 auto', padding: '36px 28px 30px', boxSizing: 'border-box' }}>
          <button onClick={onVoltar}
            style={{ display: 'flex', alignItems: 'center', gap: 4, background: 'none', border: 'none', color: V.textoSuave, fontSize: 13, fontWeight: 700, cursor: 'pointer', padding: 0, marginBottom: 18 }}>
            <ChevronLeft size={15} /> Todos os cursos
          </button>
          <div style={{ fontSize: 12, fontWeight: 800, color: V.dourado, textTransform: 'uppercase', letterSpacing: 1.6, marginBottom: 8 }}>
            {comecou ? 'Continue de onde parou' : 'Seu treinamento'}
          </div>
          <h1 className="vit-hero-titulo" style={{ margin: '0 0 8px', fontSize: 34, fontWeight: 900, color: '#fff', lineHeight: 1.15, maxWidth: 560 }}>{curso.titulo}</h1>
          {curso.subtitulo && <p style={{ margin: '0 0 16px', fontSize: 14.5, color: V.textoSuave, maxWidth: 520 }}>{curso.subtitulo}</p>}

          <div style={{ maxWidth: 360, marginBottom: 18 }}>
            <div style={{ height: 5, background: 'rgba(255,255,255,0.15)', borderRadius: 4, overflow: 'hidden' }}>
              <div style={{ height: 5, width: `${pct}%`, background: V.dourado, borderRadius: 4, transition: 'width .4s' }} />
            </div>
            <div style={{ fontSize: 12, color: V.textoSuave, marginTop: 6 }}>
              {concluidas} de {todasLicoes.length} {todasLicoes.length === 1 ? 'aula concluída' : 'aulas concluídas'} · {pct}%
            </div>
          </div>

          <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
            {proxima && (
              <button onClick={() => onAssistir(proxima)}
                style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '13px 22px', background: '#fff', color: '#0b1220', border: 'none', borderRadius: 10, fontWeight: 900, fontSize: 15, cursor: 'pointer' }}>
                <Play size={18} fill="#0b1220" /> {comecou ? 'Continuar' : 'Começar'}: Aula {numero(proxima)}
              </button>
            )}
            {curso.tem_dossie && (
              <button onClick={onDossie}
                style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '13px 20px', background: 'rgba(255,255,255,0.12)', color: '#fff', border: `1px solid ${V.vidroBorda}`, borderRadius: 10, fontWeight: 800, fontSize: 15, cursor: 'pointer', backdropFilter: 'blur(10px)', WebkitBackdropFilter: 'blur(10px)' }}>
                <BookOpen size={17} /> Meu Dossiê
              </button>
            )}
          </div>
        </div>
      </section>

      {/* FILEIRAS: uma por módulo (dia) */}
      <div style={{ maxWidth: 1200, margin: '0 auto', padding: '8px 28px 0', boxSizing: 'border-box' }}>
        {curso.modulos.map((mod) => (
          <section key={mod.titulo} style={{ marginTop: 26 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: '6px 10px', marginBottom: 10, flexWrap: 'wrap' }}>
              <h2 style={{ margin: 0, fontSize: 17, fontWeight: 800, color: '#fff' }}>{mod.titulo}</h2>
              {mod.bloqueado && (
                <span style={{ fontSize: 11.5, fontWeight: 800, color: '#111', background: V.dourado, borderRadius: 20, padding: '3px 10px' }}>abre {abreQuando(mod.abreEm)}</span>
              )}
            </div>
            <div className="vit-fileira">
              {mod.licoes.map((lic) => {
                const feita = !!progresso[lic.id];
                const pode = !mod.bloqueado && podeAssistir(lic);
                return (
                  <button key={lic.id} className="vit-card" disabled={!pode} onClick={() => onAssistir(lic)}
                    style={{ textAlign: 'left', padding: 0, border: `1px solid ${V.vidroBorda}`, borderRadius: 12, overflow: 'hidden', background: '#0d1830', color: '#fff', cursor: pode ? 'pointer' : 'default', opacity: pode ? 1 : 0.55, fontFamily: 'inherit' }}>
                    <div style={{ position: 'relative', aspectRatio: '16 / 9', background: `linear-gradient(135deg, ${V.fundo2}, ${V.azulVideo})`, overflow: 'hidden' }}>
                      {banner && <img src={banner} alt="" aria-hidden style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', objectFit: 'cover', objectPosition: 'right center', filter: 'brightness(0.35)' }} />}
                      <span style={{ position: 'absolute', left: 12, bottom: 4, fontSize: 64, fontWeight: 900, lineHeight: 1, color: 'transparent', WebkitTextStroke: `2px ${V.dourado}` }}>{numero(lic)}</span>
                      <span style={{ position: 'absolute', top: '50%', left: '50%', transform: 'translate(-50%,-50%)', width: 46, height: 46, borderRadius: '50%', background: 'rgba(255,255,255,0.16)', border: '1px solid rgba(255,255,255,0.35)', display: 'flex', alignItems: 'center', justifyContent: 'center', backdropFilter: 'blur(6px)', WebkitBackdropFilter: 'blur(6px)' }}>
                        {pode ? <Play size={20} fill="#fff" color="#fff" /> : <Lock size={18} color="#fff" />}
                      </span>
                      {feita && (
                        <span style={{ position: 'absolute', top: 8, right: 8, display: 'flex', alignItems: 'center', gap: 4, fontSize: 11, fontWeight: 800, background: '#059669', color: '#fff', borderRadius: 20, padding: '3px 8px' }}>
                          <CheckCircle2 size={12} /> Assistida
                        </span>
                      )}
                      {feita && <span style={{ position: 'absolute', left: 0, right: 0, bottom: 0, height: 4, background: V.dourado }} />}
                    </div>
                    <div style={{ padding: '10px 12px 12px' }}>
                      <div style={{ fontSize: 13.5, fontWeight: 800, lineHeight: 1.35, display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical', overflow: 'hidden' }}>{lic.titulo}</div>
                      <div style={{ fontSize: 11.5, color: V.textoSuave, marginTop: 4 }}>
                        {mod.bloqueado ? `Abre ${abreQuando(mod.abreEm)}` : lic.duracao || (pode ? 'Assistir' : 'Bloqueada')}
                      </div>
                    </div>
                  </button>
                );
              })}
            </div>
          </section>
        ))}
      </div>
    </div>
  );
}
