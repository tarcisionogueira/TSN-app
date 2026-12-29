import React, { useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { ArrowRight, CheckCircle2, AlertTriangle, FileText, BarChart3, Scale, Calculator } from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { usePlanos } from '../contexts/PlanosContext';
import { registrarEvento } from '../utils/tracker';
import { EXEMPLO, contaExemplo } from '../lib/relatorio-exemplo';

/**
 * RELATÓRIO DE EXEMPLO (dono, 29/12) — pública, sem login. O Explorador deixou de ter 3 relatórios grátis; esta
 * página mostra o que o assinante recebe. O imóvel é FICTÍCIO e isso é dito no topo e no rodapé: relatório real traz
 * nome, CPF e processo de terceiros, que não podem ir para página aberta. As contas saem de `lib/relatorio-exemplo.js`.
 */
const brl = (v) => Number(v).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL', maximumFractionDigits: 0 });
const pct = (v) => `${Number(v).toLocaleString('pt-BR', { maximumFractionDigits: 1 })}%`;

const caixa = { background: 'white', border: '1px solid #e2e8f0', borderRadius: 16, padding: '20px 22px' };
const texto = { fontSize: 14, color: '#475569', lineHeight: 1.65, margin: 0 };

function Titulo({ Icon, children }) {
  return (
    <h2 style={{ display: 'flex', alignItems: 'center', gap: 9, fontSize: 18, fontWeight: 900, color: '#0f172a', margin: '0 0 12px' }}>
      <Icon size={19} color="#0D63DB" style={{ flexShrink: 0 }} /> {children}
    </h2>
  );
}

function Linha({ rotulo, valor, forte, cor }) {
  return (
    <div style={{ display: 'flex', justifyContent: 'space-between', gap: 14, padding: '9px 0', borderTop: '1px solid #f1f5f9', fontSize: 14 }}>
      <span style={{ color: forte ? '#0f172a' : '#64748b', fontWeight: forte ? 800 : 500 }}>{rotulo}</span>
      <span style={{ fontWeight: 800, color: cor || '#0f172a', textAlign: 'right', whiteSpace: 'nowrap' }}>{valor}</span>
    </div>
  );
}

export default function RelatorioExemplo() {
  const nav = useNavigate();
  const { user, role } = useAuth();
  const planos = usePlanos();
  const preco = Number(planos?.top2?.preco) > 0 ? planos.top2.precoLabel : null;
  // Só quem não tem relatório no plano recebe o convite de assinatura; assinante e equipe vão para a busca.
  const convidar = !user || role === 'explorador';
  const c = contaExemplo();
  const e = EXEMPLO;

  useEffect(() => { window.scrollTo(0, 0); }, []);

  const assinar = (onde) => {
    registrarEvento('lp_cta', { alvo: `exemplo_${onde}${user ? '' : '_anon'}` });
    const destino = '/checkout?plano=top2';
    nav(user ? destino : `/login?modo=cadastro&plano=top2&next=${encodeURIComponent(destino)}`);
  };
  const Botao = ({ onde }) => (
    <button onClick={() => (convidar ? assinar(onde) : nav('/buscar'))}
      style={{ display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: 8, padding: '13px 22px', background: '#0D63DB', color: 'white', border: 'none', borderRadius: 12, fontWeight: 800, fontSize: 15, cursor: 'pointer' }}>
      {convidar ? `Assinar o Investidor Pro${preco ? ` · ${preco}/mês` : ''}` : 'Escolher um imóvel para analisar'} <ArrowRight size={16} />
    </button>
  );

  return (
    <div style={{ maxWidth: 860, margin: '0 auto', padding: '24px 16px 72px', display: 'flex', flexDirection: 'column', gap: 16 }}>
      <div style={{ background: '#fffbeb', border: '1px solid #fde68a', borderRadius: 12, padding: '11px 15px', fontSize: 13.5, color: '#92400e', lineHeight: 1.55 }}>
        <strong>Relatório de exemplo.</strong> O imóvel, os anúncios e o processo abaixo são fictícios. Servem para você ver o que recebe ao assinar o Investidor Pro.
      </div>

      <div style={{ background: 'linear-gradient(135deg,#0f172a 0%,#0B4BA6 100%)', borderRadius: 18, padding: '26px 24px', color: 'white' }}>
        <div style={{ fontSize: 12, fontWeight: 800, color: '#93c5fd', textTransform: 'uppercase', letterSpacing: 1.2 }}>Relatório BidPro</div>
        <h1 style={{ fontSize: 'clamp(22px,4vw,30px)', fontWeight: 900, lineHeight: 1.2, margin: '8px 0 6px' }}>{e.titulo}</h1>
        <div style={{ fontSize: 14, color: '#cbd5e1' }}>{e.resumo}</div>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))', gap: 10, marginTop: 20 }}>
          {[['Lance mínimo', brl(e.lanceMinimo)], ['Valor de mercado', brl(c.valorMercado)], ['Lance máximo sugerido', brl(c.lanceMaximo)], ['Retorno estimado', pct(c.retorno)]].map(([r, v]) => (
            <div key={r} style={{ background: 'rgba(255,255,255,0.09)', border: '1px solid rgba(255,255,255,0.14)', borderRadius: 12, padding: '12px 14px' }}>
              <div style={{ fontSize: 12, color: '#cbd5e1' }}>{r}</div>
              <div style={{ fontSize: 20, fontWeight: 900, marginTop: 3 }}>{v}</div>
            </div>
          ))}
        </div>
      </div>

      <div style={caixa}>
        <Titulo Icon={BarChart3}>Quanto o imóvel vale</Titulo>
        <p style={texto}>Comparamos com anúncios do mesmo tipo na região. No relatório real, cada anúncio vem com a fonte e o link, quando disponível.</p>
        <div style={{ overflowX: 'auto', marginTop: 12 }}>
          <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13.5 }}>
            <thead><tr>{['Anúncio', 'Área', 'Preço', 'Por m²'].map((h, i) => (
              <th key={h} style={{ textAlign: i ? 'right' : 'left', padding: '8px 6px', color: '#64748b', fontWeight: 700, borderBottom: '1px solid #e2e8f0' }}>{h}</th>))}</tr></thead>
            <tbody>{c.comparaveis.map((a) => (
              <tr key={a.onde}>
                <td style={{ padding: '9px 6px', color: '#334155', borderBottom: '1px solid #f1f5f9' }}>{a.onde}</td>
                <td style={{ padding: '9px 6px', textAlign: 'right', color: '#334155', borderBottom: '1px solid #f1f5f9', whiteSpace: 'nowrap' }}>{a.m2} m²</td>
                <td style={{ padding: '9px 6px', textAlign: 'right', color: '#334155', borderBottom: '1px solid #f1f5f9', whiteSpace: 'nowrap' }}>{brl(a.preco)}</td>
                <td style={{ padding: '9px 6px', textAlign: 'right', fontWeight: 800, borderBottom: '1px solid #f1f5f9', whiteSpace: 'nowrap' }}>{brl(a.preco / a.m2)}</td>
              </tr>))}</tbody>
          </table>
        </div>
        <p style={{ ...texto, marginTop: 12 }}>O valor do meio é <strong>{brl(c.valorM2)} por m²</strong>. Para {e.areaM2} m², o imóvel vale cerca de <strong>{brl(c.valorMercado)}</strong>.</p>
      </div>

      <div style={caixa}>
        <Titulo Icon={Calculator}>Quanto custa arrematar e quanto sobra</Titulo>
        <Linha rotulo="Lance" valor={brl(e.lanceMinimo)} />
        {c.custos.map(([r, v]) => <Linha key={r} rotulo={r} valor={brl(v)} />)}
        <Linha rotulo="Total investido" valor={brl(c.investido)} forte />
        <Linha rotulo="Venda, já sem a corretagem de 6%" valor={brl(c.vendaLiquida)} />
        <Linha rotulo="Imposto sobre o ganho (15%)" valor={brl(c.imposto)} />
        <Linha rotulo="Lucro estimado" valor={brl(c.lucro)} forte cor="#059669" />
        <Linha rotulo="Retorno sobre o investido" valor={pct(c.retorno)} forte cor="#059669" />
        <p style={{ ...texto, marginTop: 14, background: '#eff6ff', border: '1px solid #bfdbfe', borderRadius: 12, padding: '12px 14px', color: '#1e3a8a' }}>
          <strong>Até quanto dar de lance: {brl(c.lanceMaximo)}.</strong> Acima disso, o retorno cai para menos de {pct(e.retornoMinimo * 100)}.
        </p>
      </div>

      <div style={caixa}>
        <Titulo Icon={Scale}>O que os documentos dizem</Titulo>
        <p style={texto}>Lidos: edital, matrícula e andamento do processo. Risco do exemplo: <strong style={{ color: '#b45309' }}>atenção</strong>.</p>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 12, marginTop: 14 }}>
          {e.documental.map((d) => (
            <div key={d.titulo} style={{ display: 'flex', gap: 10, alignItems: 'flex-start' }}>
              {d.ok ? <CheckCircle2 size={18} color="#059669" style={{ flexShrink: 0, marginTop: 2 }} /> : <AlertTriangle size={18} color="#d97706" style={{ flexShrink: 0, marginTop: 2 }} />}
              <div>
                <div style={{ fontSize: 14, fontWeight: 800, color: '#0f172a' }}>{d.titulo}</div>
                <div style={{ fontSize: 13.5, color: '#475569', lineHeight: 1.6 }}>{d.texto}</div>
              </div>
            </div>
          ))}
        </div>
      </div>

      <div style={caixa}>
        <Titulo Icon={FileText}>O que fazer antes do lance</Titulo>
        <ol style={{ margin: 0, paddingLeft: 20, fontSize: 14, color: '#334155', lineHeight: 1.8 }}>
          {e.antesDoLance.map((t) => <li key={t}>{t}</li>)}
        </ol>
      </div>

      <div style={{ ...caixa, border: '2px solid #bfdbfe', textAlign: 'center', padding: '26px 22px' }}>
        <div style={{ fontSize: 20, fontWeight: 900, color: '#0f172a', lineHeight: 1.3 }}>Receba esta análise do imóvel que você escolher</div>
        <p style={{ ...texto, margin: '8px auto 18px', maxWidth: 560 }}>
          No Investidor Pro são 10 relatórios de mercado, 10 documentais e 10 de veículos por mês, com o leiloeiro, o link do lote, o edital e a matrícula.
        </p>
        <Botao onde="fim" />
        <div style={{ marginTop: 12 }}>
          <button onClick={() => nav('/planos')} style={{ background: 'none', border: 'none', padding: 6, color: '#475569', fontSize: 13.5, textDecoration: 'underline', cursor: 'pointer' }}>Comparar os planos</button>
        </div>
      </div>

      <p style={{ fontSize: 12.5, color: '#64748b', lineHeight: 1.6, margin: 0, textAlign: 'center' }}>
        Exemplo resumido, com dados fictícios. O conteúdo de cada relatório depende dos documentos e anúncios encontrados. As estimativas não garantem resultado e não substituem a orientação de um advogado.
      </p>
    </div>
  );
}
