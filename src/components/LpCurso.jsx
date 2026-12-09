import React from 'react';
import { AZUL, NAVY, LATAO } from '../utils/marca';

// Seções de VENDA da página pública do curso (/p/curso/:id), 09/12. O texto vem de
// src/data/lpCursos.js. A caixa de compra continua sendo a da ProdutoPublico (preço, meio de
// pagamento e cadastro embutido); aqui só há botões que levam até ela.

const titulo = { fontSize: 22, fontWeight: 900, color: '#0B1B33', margin: '0 0 14px', lineHeight: 1.25, textWrap: 'balance' };
const card = { background: '#fff', border: '1px solid #e5e7eb', borderRadius: 14, padding: '16px 18px' };

export function HeroLp({ lp, onComprar }) {
  return (
    <div style={{ marginBottom: 28 }}>
      <span style={{ display: 'inline-block', background: LATAO, color: NAVY, fontWeight: 800, fontSize: 12, padding: '5px 12px', borderRadius: 999, textTransform: 'uppercase', letterSpacing: 0.6, marginBottom: 12 }}>{lp.selo}</span>
      <p style={{ fontSize: 19, fontWeight: 700, color: '#0B1B33', lineHeight: 1.45, margin: '0 0 10px' }}>{lp.promessa}</p>
      <p style={{ fontSize: 15, color: '#475569', lineHeight: 1.7, margin: '0 0 18px' }}>{lp.apoio}</p>
      <BotaoComprar onComprar={onComprar} />
    </div>
  );
}

function BotaoComprar({ onComprar, texto = 'Quero começar agora' }) {
  return (
    <button className="bp-btn-hover lp-cta" onClick={onComprar}
      style={{ background: AZUL, color: '#fff', border: 'none', borderRadius: 12, padding: '15px 26px', fontWeight: 800, fontSize: 16, cursor: 'pointer', minHeight: 48 }}>
      {texto} →
    </button>
  );
}

export default function LpCurso({ lp, temDossie, onComprar }) {
  const inclui = lp.inclui.filter(i => !i.soComDossie || temDossie);
  return (
    <div style={{ display: 'grid', gap: 34, marginBottom: 34 }}>
      <section>
        <h2 style={titulo}>O que você vai aprender</h2>
        <div style={{ display: 'grid', gap: 12 }}>
          {lp.aprende.map((a, i) => (
            <div key={a.t} style={{ ...card, display: 'grid', gridTemplateColumns: '40px minmax(0,1fr)', gap: 14, alignItems: 'start' }}>
              <span style={{ width: 40, height: 40, borderRadius: 10, background: NAVY, color: LATAO, fontWeight: 900, fontSize: 17, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>{i + 1}</span>
              <div>
                <div style={{ fontWeight: 800, fontSize: 15.5, color: '#0B1B33', marginBottom: 3 }}>{a.t}</div>
                <div style={{ fontSize: 14, color: '#475569', lineHeight: 1.6 }}>{a.d}</div>
              </div>
            </div>
          ))}
        </div>
      </section>

      <section style={{ background: `linear-gradient(135deg, ${NAVY} 0%, #12305a 100%)`, borderRadius: 18, padding: '24px 22px', color: '#fff' }}>
        <h2 style={{ ...titulo, color: '#fff' }}>O que está incluído</h2>
        <div style={{ display: 'grid', gap: 14 }}>
          {inclui.map(i => (
            <div key={i.t} style={{ display: 'grid', gridTemplateColumns: '22px minmax(0,1fr)', gap: 10 }}>
              <span style={{ color: LATAO, fontWeight: 900, fontSize: 18, lineHeight: 1.2 }}>✓</span>
              <div>
                <div style={{ fontWeight: 800, fontSize: 15.5 }}>{i.t}</div>
                <div style={{ fontSize: 14, color: '#cbd5e1', lineHeight: 1.6 }}>{i.d}</div>
              </div>
            </div>
          ))}
        </div>
        <div style={{ marginTop: 20 }}><BotaoComprar onComprar={onComprar} texto="Garantir minha vaga" /></div>
      </section>

      <section>
        <h2 style={titulo}>Para quem é</h2>
        <div style={{ display: 'grid', gap: 10 }}>
          {lp.paraQuem.map(p => (
            <div key={p} style={{ ...card, display: 'grid', gridTemplateColumns: '22px minmax(0,1fr)', gap: 10, fontSize: 14.5, color: '#334155', lineHeight: 1.6 }}>
              <span style={{ color: AZUL, fontWeight: 900 }}>✓</span><span>{p}</span>
            </div>
          ))}
        </div>
        <p style={{ fontSize: 14, color: '#64748b', lineHeight: 1.6, margin: '12px 2px 0' }}>{lp.naoE}</p>
      </section>

      <section style={{ ...card, padding: '22px 22px' }}>
        <div style={{ fontSize: 12, fontWeight: 800, color: AZUL, textTransform: 'uppercase', letterSpacing: 1, marginBottom: 6 }}>Quem vai te ensinar</div>
        <div style={{ fontSize: 21, fontWeight: 900, color: '#0B1B33' }}>{lp.autor.nome}</div>
        <div style={{ fontSize: 13.5, color: '#64748b', marginBottom: 12 }}>{lp.autor.cargo}</div>
        <p style={{ fontSize: 14.5, color: '#334155', lineHeight: 1.75, margin: '0 0 16px' }}>{lp.autor.texto}</p>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, minmax(0,1fr))', gap: 10 }}>
          {lp.autor.numeros.map(([n, r]) => (
            <div key={r} style={{ background: '#f1f5f9', borderRadius: 12, padding: '12px 8px', textAlign: 'center' }}>
              <div style={{ fontSize: 'clamp(17px, 4vw, 22px)', fontWeight: 900, color: NAVY, whiteSpace: 'nowrap' }}>{n}</div>
              <div style={{ fontSize: 12.5, color: '#64748b' }}>{r}</div>
            </div>
          ))}
        </div>
      </section>

      <section>
        <h2 style={titulo}>Perguntas frequentes</h2>
        <div style={{ display: 'grid', gap: 10 }}>
          {lp.faq.map(([q, r]) => (
            <details key={q} style={card}>
              <summary style={{ fontWeight: 800, fontSize: 15, color: '#0B1B33', cursor: 'pointer', minHeight: 24 }}>{q}</summary>
              <p style={{ fontSize: 14, color: '#475569', lineHeight: 1.65, margin: '10px 0 0' }}>{r}</p>
            </details>
          ))}
        </div>
      </section>
    </div>
  );
}

export function CtaFinalLp({ onComprar }) {
  return (
    <div style={{ background: `linear-gradient(135deg, ${NAVY} 0%, #12305a 100%)`, borderRadius: 18, padding: '26px 22px', color: '#fff', textAlign: 'center', marginTop: 30 }}>
      <div style={{ fontSize: 21, fontWeight: 900, marginBottom: 8, textWrap: 'balance' }}>Comece a analisar antes de dar o lance</div>
      <div style={{ fontSize: 14.5, color: '#cbd5e1', marginBottom: 16 }}>7 dias de treinamento + 90 dias do BidPro Investidor Pro.</div>
      <BotaoComprar onComprar={onComprar} />
    </div>
  );
}
