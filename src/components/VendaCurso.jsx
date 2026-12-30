// PÁGINA DE VENDA DO CURSO (11/12, dono): "uma tela para venda e uma tela para quem vai assistir".
// Antes, /p/curso/:id mostrava a capa num cartão branco e a lista de aulas com duração, com cara de
// player — o visitante não sabia se estava comprando ou assistindo. Aqui só tem VENDA: banner, o que é,
// o que está incluído, o conteúdo (sem vídeo), para quem é, perguntas. Quem já comprou é mandado para a
// área do aluno (/membros/curso/:id), que é a tela de assistir.
import ImagemInteira from './ImagemInteira';
import React, { useState } from 'react';
import { CheckCircle2, Lock, PlayCircle, ChevronDown, XCircle, ShieldCheck, TrendingUp, Wrench, Scale, Search } from 'lucide-react';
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

// "de R$ 1.497,00 por": só quando o servidor devolve um preço cheio maior que o cobrado.
function PrecoCheio({ texto }) {
  return <div style={{ fontSize: 14, color: V.textoSuave, marginBottom: 5 }}>de <s>{texto}</s> por</div>;
}

export function HeroVendaCurso({ produto, turma = false, precoCheioTexto, precoTexto, parcelaTexto, temAcesso, onComprar, onAssistir }) {
  const banner = bannerDoCurso(produto);
  const c = conteudoVenda(produto, turma);
  return (
    <section style={{ position: 'relative', overflow: 'hidden' }}>
      <style>{'@media (max-width:700px){ .venda-faixa{ margin:12px 8px 0 !important; padding:16px !important; } }'}</style>
      {/* Brilho azul do vídeo atrás do banner */}
      <div aria-hidden style={{ position: 'absolute', inset: 0, background: `radial-gradient(ellipse 70% 60% at 50% 0%, ${V.azulVideo}66 0%, transparent 70%)` }} />
      <div style={{ position: 'relative', maxWidth: 1080, margin: '0 auto', padding: '28px 20px 8px', boxSizing: 'border-box' }}>
        {banner ? (
          <div style={{ position: 'relative', width: '100%', aspectRatio: '16 / 9', borderRadius: 20, overflow: 'hidden', border: `1px solid ${V.vidroBorda}`, boxShadow: '0 30px 80px rgba(0,0,0,0.55)' }}>
            <ImagemInteira src={banner} alt={produto.titulo} />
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
              {(turma && c?.subtitulo) || produto.subtitulo || c?.chamada}{c?.instrutor ? <> · com <strong style={{ color: '#fff' }}>{c.instrutor}</strong></> : null}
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
                  {precoCheioTexto && <PrecoCheio texto={precoCheioTexto} />}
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

const ICONE_PILAR = [TrendingUp, Wrench, Scale];

// Seções da LP (13/12, dono: "a página do curso deve se apresentar como uma LP vendendo o curso"). Todas são
// opcionais e só aparecem quando o texto do curso (utils/vitrineCurso.js) as traz. Preço: SÓ o que o servidor
// cobra (precoTexto) — a condição especial da palestra é da abordagem comercial, nunca anunciada aqui.
export function ConteudoVendaCurso({ produto, aulas, turma = false, precoCheioTexto, precoTexto, parcelaTexto, temAcesso, onComprar }) {
  // Garantia e plano vêm do cadastro do curso (cursos_admin): o texto acompanha o que a compra libera de fato.
  const garantiaDias = Number(produto?.garantia_dias) || 7;
  const mesesPro = produto?.concede_plano === 'top2' ? Number(produto?.concede_meses) || 0 : 0;
  const bonusPro = !mesesPro ? '' : ` + ${mesesPro === 12 ? '1 ano' : `${mesesPro * 30} dias`} de Investidor Pro`;
  const c = conteudoVenda(produto, turma);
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

      {c?.virada && (
        <section style={{ ...vidro, padding: '22px 24px', borderLeft: `3px solid ${V.dourado}` }}>
          <Titulo>{c.virada.titulo}</Titulo>
          <p style={{ margin: '0 0 12px', fontSize: 15, lineHeight: 1.75 }}>{c.virada.texto}</p>
          {c.virada.itens.map((t) => (
            <div key={t} style={{ display: 'flex', gap: 10, fontSize: 14.5, lineHeight: 1.6, marginBottom: 6 }}>
              <Search size={16} color={V.dourado} style={{ flexShrink: 0, marginTop: 3 }} /><span>{t}</span>
            </div>
          ))}
        </section>
      )}

      {c?.pilares?.length > 0 && (
        <section>
          <Titulo>Os três pilares de uma boa arrematação</Titulo>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(190px, 1fr))', gap: 12 }}>
            {c.pilares.map((pl, i) => {
              const Ic = ICONE_PILAR[i] || CheckCircle2;
              return (
                <div key={pl.t} style={{ ...vidro, padding: '18px 18px' }}>
                  <Ic size={22} color={V.dourado} />
                  <div style={{ fontSize: 15.5, fontWeight: 800, color: '#fff', margin: '10px 0 6px' }}>{pl.t}</div>
                  <div style={{ fontSize: 13, lineHeight: 1.6, color: V.textoSuave }}>{pl.d}</div>
                </div>
              );
            })}
          </div>
          <p style={{ margin: '12px 2px 0', fontSize: 13.5, color: V.textoSuave, lineHeight: 1.6 }}>
            No BidPro, a inteligência artificial faz o levantamento pesado dos três. Você aprende a ler o resultado e a decidir.
          </p>
        </section>
      )}

      {c?.jornada && (
        <section style={{ ...vidro, padding: '22px 24px' }}>
          <Titulo>Como funciona</Titulo>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: 12, marginBottom: 18 }}>
            {[c.jornada.fase1, c.jornada.fase2].map((f, i) => (
              <div key={f.t} style={{ borderRadius: 14, padding: '16px 16px', background: i === 0 ? 'rgba(233,185,73,0.10)' : 'rgba(10,58,140,0.35)', border: `1px solid ${V.vidroBorda}` }}>
                <div style={{ fontSize: 11, fontWeight: 800, color: V.dourado, textTransform: 'uppercase', letterSpacing: 1.2 }}>{i === 0 ? 'Primeiro' : 'Depois'}</div>
                <div style={{ fontSize: 17, fontWeight: 900, color: '#fff', margin: '4px 0 6px' }}>{f.t}</div>
                <div style={{ fontSize: 13.5, lineHeight: 1.6, color: V.textoSuave }}>{f.d}</div>
              </div>
            ))}
          </div>
          <div style={{ fontSize: 14, fontWeight: 800, color: '#fff', marginBottom: 10 }}>Nos 7 dias você aprende a:</div>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(240px, 1fr))', gap: '8px 18px' }}>
            {c.jornada.aprende.map((t, i) => (
              <div key={t} style={{ display: 'flex', gap: 10, fontSize: 14, lineHeight: 1.55 }}>
                <span style={{ flexShrink: 0, width: 22, height: 22, borderRadius: 11, background: V.dourado, color: '#111', fontSize: 12, fontWeight: 900, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>{i + 1}</span>
                <span>{t}</span>
              </div>
            ))}
          </div>
          {c.jornada.dica && <p style={{ margin: '16px 0 0', fontSize: 13.5, lineHeight: 1.65, color: V.textoSuave, fontStyle: 'italic' }}>{c.jornada.dica}</p>}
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

      {c?.bonus?.itens?.length > 0 && (
        <section style={{ ...vidro, padding: '22px 24px', border: `1px solid ${V.dourado}` }}>
          <Titulo>{c.bonus.titulo}</Titulo>
          <p style={{ margin: '0 0 16px', fontSize: 14, lineHeight: 1.65, color: V.textoSuave }}>{c.bonus.intro}</p>
          {c.bonus.itens.map((i) => (
            <div key={i.t} style={{ display: 'flex', gap: 12, alignItems: 'flex-start', padding: '12px 0', borderTop: `1px solid ${V.vidroBorda}` }}>
              <CheckCircle2 size={18} color={V.dourado} style={{ flexShrink: 0, marginTop: 2 }} />
              <div style={{ flex: 1, minWidth: 0 }}>
                <div style={{ fontSize: 14.5, fontWeight: 800, color: '#fff' }}>{i.t}</div>
                <div style={{ fontSize: 13, lineHeight: 1.6, color: V.textoSuave, marginTop: 2 }}>{i.d}</div>
              </div>
              <div style={{ fontSize: 14, fontWeight: 800, color: V.dourado, whiteSpace: 'nowrap' }}>{i.v}</div>
            </div>
          ))}
          <div style={{ marginTop: 14, borderRadius: 14, padding: '6px 18px 14px', background: 'rgba(6,15,34,0.5)' }}>
            {c.bonus.conta.map(([k, v]) => (
              <div key={k} style={{ display: 'flex', justifyContent: 'space-between', gap: 12, padding: '8px 0', fontSize: 14 }}><span>{k}</span><span>{v}</span></div>
            ))}
            {precoTexto && (
              <div style={{ display: 'flex', justifyContent: 'space-between', gap: 12, paddingTop: 12, borderTop: `1px solid ${V.vidroBorda}`, fontSize: 18, fontWeight: 900, color: V.dourado }}>
                <span>Nesta oferta, você paga</span><span style={{ whiteSpace: 'nowrap' }}>{precoTexto}</span>
              </div>
            )}
          </div>
        </section>
      )}

      {c?.ferramenta?.length > 0 && (
        <section style={{ ...vidro, padding: '22px 24px' }}>
          <Titulo>O que o Investidor Pro libera para você</Titulo>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(240px, 1fr))', gap: '10px 18px' }}>
            {c.ferramenta.map((t) => (
              <div key={t} style={{ display: 'flex', gap: 10, fontSize: 14, lineHeight: 1.55 }}>
                <CheckCircle2 size={17} color={V.dourado} style={{ flexShrink: 0, marginTop: 2 }} /><span>{t}</span>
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

      {c?.naoE?.length > 0 && (
        <section style={{ ...vidro, padding: '22px 24px' }}>
          <Titulo>Para quem não é</Titulo>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            {c.naoE.map((t) => (
              <div key={t} style={{ display: 'flex', gap: 10, fontSize: 14.5, lineHeight: 1.6 }}>
                <XCircle size={18} color="#f87171" style={{ flexShrink: 0, marginTop: 2 }} /><span>{t}</span>
              </div>
            ))}
          </div>
        </section>
      )}

      {(c?.numeros?.length > 0 || c?.bio || c?.caso) && (
        <section style={{ ...vidro, padding: '22px 24px' }}>
          <Titulo>Quem vai te ensinar{c?.instrutor ? `: ${c.instrutor}` : ''}</Titulo>
          {c?.numeros?.length > 0 && (
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(130px, 1fr))', gap: 10, marginBottom: 16 }}>
              {c.numeros.map((x) => (
                <div key={x.d} style={{ borderRadius: 12, padding: '14px 12px', background: 'rgba(255,255,255,0.04)', border: `1px solid ${V.vidroBorda}`, textAlign: 'center' }}>
                  <div style={{ fontSize: 22, fontWeight: 900, color: V.dourado }}>{x.n}</div>
                  <div style={{ fontSize: 12, color: V.textoSuave, lineHeight: 1.4, marginTop: 4 }}>{x.d}</div>
                </div>
              ))}
            </div>
          )}
          {c?.bio && <p style={{ margin: '0 0 16px', fontSize: 14.5, lineHeight: 1.75 }}>{c.bio}</p>}
          {c?.caso && (
            <div style={{ borderRadius: 14, border: `1px solid ${V.vidroBorda}`, padding: '16px 18px', background: 'rgba(6,15,34,0.5)' }}>
              <div style={{ fontSize: 15, fontWeight: 800, color: '#fff', marginBottom: 6 }}>{c.caso.titulo}</div>
              <p style={{ margin: '0 0 12px', fontSize: 13.5, lineHeight: 1.65, color: V.textoSuave }}>{c.caso.texto}</p>
              {c.caso.linhas.map(([k, v], i) => (
                <div key={k} style={{ display: 'flex', justifyContent: 'space-between', gap: 12, padding: '7px 0', borderTop: `1px solid ${V.vidroBorda}`, fontSize: 14, fontWeight: i === c.caso.linhas.length - 1 ? 900 : 600, color: i === c.caso.linhas.length - 1 ? V.dourado : V.texto }}>
                  <span>{k}</span><span>{v}</span>
                </div>
              ))}
              {c.caso.nota && <div style={{ fontSize: 12, color: V.textoSuave, marginTop: 10, lineHeight: 1.55 }}>{c.caso.nota}</div>}
            </div>
          )}
        </section>
      )}

      {c?.garantia && (
        <section style={{ ...vidro, padding: '18px 22px', display: 'flex', gap: 14, alignItems: 'center' }}>
          <ShieldCheck size={34} color={V.dourado} style={{ flexShrink: 0 }} />
          <div style={{ minWidth: 0 }}>
            <div style={{ fontSize: 15.5, fontWeight: 800, color: '#fff', marginBottom: 3 }}>Garantia de {garantiaDias} dias</div>
            <div style={{ fontSize: 13.5, lineHeight: 1.6, color: V.textoSuave }}>{c.garantia}</div>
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

      {c && !temAcesso && precoTexto && onComprar && (
        <section style={{ borderRadius: 18, padding: '26px 24px', textAlign: 'center', background: `linear-gradient(120deg, ${V.fundo2} 0%, ${V.azulVideo} 100%)`, border: `1px solid ${V.vidroBorda}` }}>
          <div style={{ fontSize: 12, fontWeight: 800, color: V.dourado, textTransform: 'uppercase', letterSpacing: 1.4, marginBottom: 6 }}>Pronto para começar?</div>
          <div style={{ fontSize: 20, fontWeight: 900, color: '#fff', marginBottom: 4 }}>{produto.titulo}{bonusPro}</div>
          {c?.bonus && <div style={{ fontSize: 14, color: V.texto }}>com os 3 livros e todos os bônus da oferta</div>}
          {precoCheioTexto && <div style={{ marginTop: 12 }}><PrecoCheio texto={precoCheioTexto} /></div>}
          <div style={{ fontSize: 30, fontWeight: 900, color: '#fff', marginTop: precoCheioTexto ? 0 : 10 }}>{precoTexto}</div>
          {parcelaTexto && <div style={{ fontSize: 13, color: V.textoSuave, marginTop: 2 }}>{parcelaTexto}</div>}
          <button className="bp-btn-hover" onClick={onComprar}
            style={{ marginTop: 16, padding: '15px 28px', background: V.dourado, color: '#111', border: 'none', borderRadius: 12, fontWeight: 900, fontSize: 16, cursor: 'pointer' }}>
            Quero ficar pronto para arrematar →
          </button>
          {c?.garantia && <div style={{ fontSize: 12, color: V.textoSuave, marginTop: 10 }}>Garantia de {garantiaDias} dias · Acesso liberado com o pagamento confirmado</div>}
        </section>
      )}
    </div>
  );
}
