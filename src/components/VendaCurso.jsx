// PÁGINA DE VENDA DO CURSO (11/12, dono): "uma tela para venda e uma tela para quem vai assistir".
// Antes, /p/curso/:id mostrava a capa num cartão branco e a lista de aulas com duração, com cara de
// player — o visitante não sabia se estava comprando ou assistindo. Aqui só tem VENDA: banner, o que é,
// o que está incluído, o conteúdo (sem vídeo), para quem é, perguntas. Quem já comprou é mandado para a
// área do aluno (/membros/curso/:id), que é a tela de assistir.
import React, { useState } from 'react';
import { CheckCircle2, Lock, PlayCircle, ChevronDown } from 'lucide-react';
import { VITRINE as V, conteudoVenda, bannerDoCurso } from '../utils/vitrineCurso';

const vidro = {
  background: V.vidro,
  border: `1px solid ${V.vidroBorda}`,
  borderRadius: 18,
  backdropFilter: 'blur(14px)',
  WebkitBackdropFilter: 'blur(14px)',
};

function Titulo({ children }) {
  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 14 }}>
      <span style={{ width: 26, height: 3, borderRadius: 2, background: V.dourado }} />
      <h2 style={{ margin: 0, fontSize: 18, fontWeight: 800, color: '#fff', letterSpacing: 0.2 }}>{children}</h2>
    </div>
  );
}

export function HeroVendaCurso({ produto, precoTexto, parcelaTexto, temAcesso, onComprar, onAssistir }) {
  const banner = bannerDoCurso(produto);
  const c = conteudoVenda(produto);
  return (
    <section style={{ position: 'relative', overflow: 'hidden' }}>
      <style>{'@media (max-width:700px){ .venda-faixa{ margin-left:8px !important; margin-right:8px !important; padding:16px !important; } }'}</style>
      {/* Brilho azul do vídeo atrás do banner */}
      <div aria-hidden style={{ position: 'absolute', inset: 0, background: `radial-gradient(ellipse 70% 60% at 50% 0%, ${V.azulVideo}66 0%, transparent 70%)` }} />
      <div style={{ position: 'relative', maxWidth: 1080, margin: '0 auto', padding: '28px 20px 8px', boxSizing: 'border-box' }}>
        {banner ? (
          <div style={{ position: 'relative', width: '100%', aspectRatio: '16 / 9', borderRadius: 20, overflow: 'hidden', border: `1px solid ${V.vidroBorda}`, boxShadow: '0 30px 80px rgba(0,0,0,0.55)' }}>
            <img src={banner} alt={produto.titulo} style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', objectFit: 'cover', display: 'block' }} />
          </div>
        ) : (
          <div style={{ borderRadius: 20, border: `1px solid ${V.vidroBorda}`, padding: '56px 36px', background: `linear-gradient(120deg, ${V.fundo2} 0%, ${V.azulVideo} 100%)` }}>
            <div style={{ fontSize: 12, fontWeight: 800, color: V.dourado, textTransform: 'uppercase', letterSpacing: 1.6, marginBottom: 10 }}>Curso BidPro</div>
            <h1 style={{ margin: 0, fontSize: 38, lineHeight: 1.15, fontWeight: 900, color: '#fff' }}>{produto.titulo}</h1>
          </div>
        )}

        {/* Faixa de vidro sob o banner: o que é, o preço e a ação — sem precisar rolar. */}
        <div className="venda-faixa" style={{ ...vidro, marginTop: -34, marginLeft: 22, marginRight: 22, position: 'relative', padding: '18px 22px', display: 'flex', alignItems: 'center', gap: 18, flexWrap: 'wrap' }}>
          <div style={{ flex: '1 1 300px', minWidth: 0 }}>
            {c?.selo && !banner && <div style={{ fontSize: 11, fontWeight: 800, color: V.dourado, textTransform: 'uppercase', letterSpacing: 1.4, marginBottom: 4 }}>{c.selo}</div>}
            <h1 style={{ margin: 0, fontSize: 22, fontWeight: 900, color: '#fff', lineHeight: 1.25 }}>{produto.titulo}</h1>
            <div style={{ fontSize: 13.5, color: V.textoSuave, marginTop: 4 }}>
              {produto.subtitulo || c?.chamada}{c?.instrutor ? <> · com <strong style={{ color: '#fff' }}>{c.instrutor}</strong></> : null}
            </div>
          </div>
          {temAcesso ? (
            <button className="bp-btn-hover" onClick={onAssistir}
              style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '14px 22px', background: V.dourado, color: '#111', border: 'none', borderRadius: 12, fontWeight: 900, fontSize: 15, cursor: 'pointer', whiteSpace: 'nowrap' }}>
              <PlayCircle size={18} /> Ir para a área do aluno
            </button>
          ) : (
            <div style={{ display: 'flex', alignItems: 'center', gap: 16, flexWrap: 'wrap' }}>
              {precoTexto && (
                <div style={{ textAlign: 'right' }}>
                  <div style={{ fontSize: 24, fontWeight: 900, color: '#fff', lineHeight: 1 }}>{precoTexto}</div>
                  {parcelaTexto && <div style={{ fontSize: 12, color: V.textoSuave, marginTop: 3 }}>{parcelaTexto}</div>}
                </div>
              )}
              <button className="bp-btn-hover" onClick={onComprar}
                style={{ padding: '14px 24px', background: V.dourado, color: '#111', border: 'none', borderRadius: 12, fontWeight: 900, fontSize: 15, cursor: 'pointer', whiteSpace: 'nowrap' }}>
                Quero começar →
              </button>
            </div>
          )}
        </div>
      </div>
    </section>
  );
}

export function ConteudoVendaCurso({ produto, aulas }) {
  const c = conteudoVenda(produto);
  const [aberta, setAberta] = useState(0);
  const modulos = aulas.reduce((acc, a) => {
    const m = a.modulo || 'Conteúdo';
    (acc[m] = acc[m] || []).push(a);
    return acc;
  }, {});
  const sobre = c?.sobre || produto.descricao;

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 22, color: V.texto }}>
      {sobre && (
        <section style={{ ...vidro, padding: '22px 24px' }}>
          <Titulo>Sobre o treinamento</Titulo>
          <p style={{ margin: 0, fontSize: 15, lineHeight: 1.8, color: V.texto, whiteSpace: 'pre-wrap' }}>{sobre}</p>
        </section>
      )}

      {c?.incluso?.length > 0 && (
        <section>
          <Titulo>O que você recebe</Titulo>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: 12 }}>
            {c.incluso.map((i) => (
              <div key={i.t} style={{ ...vidro, padding: '18px 18px' }}>
                <CheckCircle2 size={20} color={V.dourado} />
                <div style={{ fontSize: 15, fontWeight: 800, color: '#fff', margin: '10px 0 6px' }}>{i.t}</div>
                <div style={{ fontSize: 13, lineHeight: 1.6, color: V.textoSuave }}>{i.d}</div>
              </div>
            ))}
          </div>
        </section>
      )}

      {aulas.length > 0 && (
        <section style={{ ...vidro, padding: '22px 24px' }}>
          <Titulo>O que você vai aprender</Titulo>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            {Object.entries(modulos).map(([mod, licoes], mi) => (
              <div key={mod} style={{ borderRadius: 14, border: `1px solid ${V.vidroBorda}`, overflow: 'hidden' }}>
                <button onClick={() => setAberta(aberta === mi ? -1 : mi)}
                  style={{ width: '100%', display: 'flex', alignItems: 'center', gap: 12, padding: '14px 16px', background: 'rgba(255,255,255,0.04)', border: 'none', color: '#fff', cursor: 'pointer', textAlign: 'left', fontFamily: 'inherit' }}>
                  <span style={{ flex: 1, fontSize: 14.5, fontWeight: 800 }}>{mod}</span>
                  <span style={{ fontSize: 12, color: V.textoSuave }}>{licoes.length} {licoes.length === 1 ? 'aula' : 'aulas'}</span>
                  <ChevronDown size={16} color={V.textoSuave} style={{ transform: aberta === mi ? 'rotate(180deg)' : 'none', transition: 'transform .2s' }} />
                </button>
                {aberta === mi && licoes.map((l) => (
                  <div key={l.titulo} style={{ padding: '12px 16px 14px', borderTop: `1px solid ${V.vidroBorda}` }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 14, fontWeight: 700, color: '#fff' }}>
                      {l.gratis ? <PlayCircle size={14} color={V.dourado} /> : <Lock size={13} color={V.textoSuave} />}
                      {l.titulo}
                    </div>
                    {l.descricao && <p style={{ margin: '6px 0 0 21px', fontSize: 13, lineHeight: 1.65, color: V.textoSuave }}>{l.descricao}</p>}
                  </div>
                ))}
              </div>
            ))}
          </div>
        </section>
      )}

      {c?.paraQuem?.length > 0 && (
        <section style={{ ...vidro, padding: '22px 24px' }}>
          <Titulo>Para quem é</Titulo>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            {c.paraQuem.map((t) => (
              <div key={t} style={{ display: 'flex', gap: 10, fontSize: 14.5, lineHeight: 1.6 }}>
                <CheckCircle2 size={18} color={V.dourado} style={{ flexShrink: 0, marginTop: 2 }} />
                <span>{t}</span>
              </div>
            ))}
          </div>
        </section>
      )}

      {c?.faq?.length > 0 && (
        <section style={{ ...vidro, padding: '22px 24px' }}>
          <Titulo>Perguntas frequentes</Titulo>
          {c.faq.map((f) => (
            <div key={f.p} style={{ padding: '10px 0', borderTop: `1px solid ${V.vidroBorda}` }}>
              <div style={{ fontSize: 14.5, fontWeight: 800, color: '#fff', marginBottom: 4 }}>{f.p}</div>
              <div style={{ fontSize: 13.5, lineHeight: 1.65, color: V.textoSuave }}>{f.r}</div>
            </div>
          ))}
        </section>
      )}
    </div>
  );
}
