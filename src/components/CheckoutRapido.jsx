/**
 * CheckoutRapido — a tela só de pagamento do link de campanha (`?oferta=`), 13/12, dono:
 * "quando a pessoa clicou no botão e caiu ali, ela só tem que pagar — já passou por uma página de vendas".
 *
 * Sem senha e sem código por e-mail: nome, e-mail, WhatsApp, CPF, um aceite, boleto ou cartão. A conta nasce
 * no servidor (api/_checkout-rapido.js) e a pessoa cria a senha pelo e-mail de acesso, depois do pagamento.
 * Quem já está logado paga pela própria conta (mesma ação da página completa). Preço: sempre do servidor.
 */
import { useEffect, useRef, useState } from 'react';
import { apiCall } from '../utils/apiCall';
import { atribuicaoParaCompra } from '../utils/marketing';
import { trackCheckoutIniciado } from '../utils/gtag';
import { AZUL, NAVY, VERDE, corSuave } from '../utils/marca';

const brl = (v) => Number(v).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const soDigitos = (s) => String(s || '').replace(/\D/g, '');
const mascaraCpf = (s) => soDigitos(s).slice(0, 11).replace(/(\d{3})(\d)/, '$1.$2').replace(/(\d{3})(\d)/, '$1.$2').replace(/(\d{3})(\d{1,2})$/, '$1-$2');
const mascaraTel = (s) => {
  const d = soDigitos(s).slice(0, 11);
  if (d.length <= 2) return d;
  if (d.length <= 7) return `(${d.slice(0, 2)}) ${d.slice(2)}`;
  return `(${d.slice(0, 2)}) ${d.slice(2, d.length - 4)}-${d.slice(-4)}`;
};
const mascaraCartao = (s) => soDigitos(s).slice(0, 19).replace(/(\d{4})(?=\d)/g, '$1 ');
const mascaraValidade = (s) => { const d = soDigitos(s).slice(0, 4); return d.length > 2 ? `${d.slice(0, 2)}/${d.slice(2)}` : d; };
const mascaraCep = (s) => { const d = soDigitos(s).slice(0, 8); return d.length > 5 ? `${d.slice(0, 5)}-${d.slice(5)}` : d; };

export default function CheckoutRapido({
  tipo, id, produto, preco, precoCheio, parcelas, totalCartao, restante, user, nomePerfil,
  extras, refCod, termoTexto, termoVersao, onPago, onVerPagina, onEntrar,
}) {
  const [nome, setNome] = useState(nomePerfil || '');
  const [email, setEmail] = useState('');
  const [tel, setTel] = useState('');
  const [cpf, setCpf] = useState('');
  const [aceite, setAceite] = useState(false);
  const [meio, setMeio] = useState(parcelas > 0 ? 'cartao' : 'boleto');
  const [enviando, setEnviando] = useState(false);
  const [erro, setErro] = useState('');
  const [pronto, setPronto] = useState(null); // { compraId, meio, link, linha, vencimento }
  const [copiado, setCopiado] = useState(false);
  const [pago, setPago] = useState(false);
  // Cartão digitado aqui (13/12, dono): vai direto ao Asaas pelo servidor, sem abrir a fatura do Asaas.
  const [cartao, setCartao] = useState({ numero: '', validade: '', cvv: '', titular: '', cep: '', numero_endereco: '' });
  const mudaCartao = (k, v) => setCartao((c) => ({ ...c, [k]: v }));
  // Em ref: a página re-renderiza a cada segundo (contagem regressiva) e a função nova reiniciaria o intervalo.
  const onPagoRef = useRef(onPago);
  onPagoRef.current = onPago;

  // Aguarda a confirmação do pagamento (o id da compra é a credencial; ver checkout_rapido_status).
  useEffect(() => {
    if (!pronto?.compraId || pago) return undefined;
    const t = setInterval(async () => {
      try {
        const r = await apiCall('/api/asaas', { method: 'POST', body: JSON.stringify({ action: 'checkout_rapido_status', compra_id: pronto.compraId }) });
        const j = await r.json().catch(() => ({}));
        if (r.ok && j.pago) { setPago(true); if (user) onPagoRef.current?.(); }
      } catch (e) { console.warn('[checkout-rapido] status:', e?.message || e); }
    }, 6000);
    return () => clearInterval(t);
  }, [pronto?.compraId, pago]);

  async function pagar() {
    setErro('');
    if (!aceite) { setErro('Marque o aceite dos termos para continuar.'); return; }
    if (!user) {
      if (String(nome).trim().split(/\s+/).length < 2) { setErro('Digite seu nome e sobrenome.'); return; }
      if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email.trim())) { setErro('Confira o seu e-mail.'); return; }
      if (soDigitos(tel).length < 10) { setErro('Informe o seu WhatsApp com DDD.'); return; }
    }
    if (soDigitos(cpf).length !== 11) { setErro('Informe o seu CPF (só números).'); return; }
    const comCartao = meio === 'cartao' && parcelas > 0;
    if (comCartao) {
      if (user && soDigitos(tel).length < 10) { setErro('Informe o seu WhatsApp com DDD.'); return; }
      if (soDigitos(cartao.numero).length < 13) { setErro('Confira o número do cartão.'); return; }
      if (soDigitos(cartao.validade).length !== 4) { setErro('Confira a validade do cartão (MM/AA).'); return; }
      if (soDigitos(cartao.cvv).length < 3) { setErro('Confira o código de segurança (CVV).'); return; }
      if (cartao.titular.trim().split(/\s+/).length < 2) { setErro('Digite o nome como está impresso no cartão.'); return; }
      if (soDigitos(cartao.cep).length !== 8) { setErro('Informe o CEP do titular do cartão.'); return; }
      if (!cartao.numero_endereco.trim()) { setErro('Informe o número do endereço.'); return; }
    }
    setEnviando(true);
    trackCheckoutIniciado(produto?.titulo || `${tipo} ${id}`, preco);
    try {
      const v = soDigitos(cartao.validade);
      const comum = {
        produto_tipo: tipo, produto_id: id, ref: refCod || '', extras, meio: parcelas > 0 ? meio : undefined, cpf: soDigitos(cpf), atrib: atribuicaoParaCompra(),
        ...(comCartao ? { cartao: { numero: soDigitos(cartao.numero), mes: v.slice(0, 2), ano: v.slice(2), cvv: soDigitos(cartao.cvv), titular: cartao.titular.trim(), cep: soDigitos(cartao.cep), numero_endereco: cartao.numero_endereco.trim() } } : {}),
      };
      const corpo = user
        ? { action: 'criar_cobranca_avulsa', ...comum, nome: nomePerfil || nome, email: user.email, ...(soDigitos(tel) ? { telefone: soDigitos(tel) } : {}) }
        : { action: 'checkout_rapido', ...comum, nome, email: email.trim().toLowerCase(), telefone: soDigitos(tel), aceite: true, termos_versao: termoVersao, valor_exibido: preco };
      const r = await apiCall('/api/asaas', { method: 'POST', body: JSON.stringify(corpo) });
      const j = await r.json().catch(() => ({}));
      if (j?.error === 'entrar_para_pagar') { setErro('Este e-mail já tem conta no BidPro. Entre com a sua senha para pagar.'); return; }
      if (j?.error === 'cartao_recusado') {
        setCartao((c) => ({ ...c, cvv: '' }));
        setErro(`O cartão não foi aprovado${j.motivo ? ` (${j.motivo})` : ''}. Confira os dados ou use outro cartão.`);
        return;
      }
      if (!r.ok || j?.error) {
        throw new Error(
          j?.error === 'plano_ja_superior' ? 'O seu plano já inclui este treinamento.'
          : j?.error === 'cpf_necessario' ? 'Informe o seu CPF para gerar o boleto.'
          : j?.error === 'gratuito' ? 'Este conteúdo já é gratuito para você.'
          : (j?.error || 'Não foi possível gerar o pagamento. Tente de novo.'));
      }
      if (j.ja_tem) { setErro('Este e-mail já tem acesso a este conteúdo. Entre na sua conta para assistir.'); return; }
      if (comCartao && j.pago) {
        setCartao({ numero: '', validade: '', cvv: '', titular: '', cep: '', numero_endereco: '' });
        setPago(true); if (user) onPagoRef.current?.();
        return;
      }
      if (comCartao && j.compra_id) {   // aprovado depois (análise do emissor): a tela avisa sozinha
        setCartao({ numero: '', validade: '', cvv: '', titular: '', cep: '', numero_endereco: '' });
        setPronto({ compraId: j.compra_id, meio: 'cartao_analise' });
        return;
      }
      if (!j.linkPagamento) throw new Error('Não foi possível gerar o pagamento. Tente de novo.');
      setPronto({ compraId: j.compra_id, meio: j.meio, link: j.linkPagamento, linha: j.linhaDigitavel || null, vencimento: j.vencimento || null });
    } catch (e) {
      setErro(e?.message || 'Erro ao gerar o pagamento.');
    } finally { setEnviando(false); }
  }

  const campo = { width: '100%', padding: '13px 14px', marginBottom: 10, border: '1px solid #cbd5e1', borderRadius: 10, fontSize: 15, boxSizing: 'border-box', background: 'white' };
  const valorBotao = meio === 'cartao' && parcelas > 0 ? `${parcelas}x de R$ ${brl(totalCartao / parcelas)}` : `R$ ${brl(preco)}`;

  return (
    <div style={{ minHeight: '100vh', background: `linear-gradient(180deg, ${NAVY} 0%, #0d2a50 260px, #f1f5f9 260px)`, padding: '20px 16px 48px', boxSizing: 'border-box' }}>
      <div style={{ maxWidth: 460, margin: '0 auto' }}>
        <img src="/logo.webp" alt="BidPro Brasil" width={98} height={36} style={{ height: 32, width: 'auto', display: 'block', margin: '0 auto 18px' }} />
        <div style={{ background: 'white', borderRadius: 18, padding: '22px 20px', boxShadow: '0 12px 36px rgba(15,23,42,0.18)' }}>
          <div style={{ fontSize: 12, fontWeight: 800, color: AZUL, textTransform: 'uppercase', letterSpacing: 1 }}>Finalizar inscrição</div>
          <h1 style={{ fontSize: 20, fontWeight: 900, color: '#0f172a', margin: '6px 0 10px', lineHeight: 1.3 }}>{produto?.titulo}</h1>
          <div style={{ display: 'flex', alignItems: 'baseline', gap: 10, flexWrap: 'wrap', marginBottom: restante ? 6 : 16 }}>
            {precoCheio > preco && <span style={{ color: '#94a3b8', textDecoration: 'line-through', fontSize: 15 }}>R$ {brl(precoCheio)}</span>}
            <span style={{ fontSize: 26, fontWeight: 900, color: '#0f172a' }}>R$ {brl(preco)}</span>
            {parcelas > 0 && <span style={{ fontSize: 13, color: '#475569' }}>ou {parcelas}x de R$ {brl(totalCartao / parcelas)}</span>}
          </div>
          {restante && <div style={{ fontSize: 12.5, color: '#b45309', fontWeight: 700, marginBottom: 16 }}>Condição especial termina em {restante}</div>}

          {pago ? (
            <div style={{ background: corSuave(VERDE, '14'), border: `1px solid ${corSuave(VERDE, '55')}`, borderRadius: 12, padding: 16, color: '#14532d', fontSize: 14.5, lineHeight: 1.6 }}>
              <strong>Pagamento confirmado!</strong><br />
              {user ? 'O acesso já está liberado na sua conta.' : 'Em instantes chega no seu e-mail o botão para criar a sua senha e acessar o curso.'}
            </div>
          ) : pronto ? (
            <div>
              {pronto.meio === 'cartao_analise' ? (
                <div style={{ background: '#fffbeb', border: '1px solid #fde68a', borderRadius: 12, padding: 14, fontSize: 14, color: '#92400e', lineHeight: 1.6 }}>
                  <strong>Pagamento em análise.</strong> O emissor do cartão está conferindo a compra. Assim que aprovar, o acesso chega no seu e-mail.
                </div>
              ) : pronto.meio === 'boleto' ? (
                <>
                  <div style={{ fontWeight: 800, fontSize: 15, color: '#0f172a', marginBottom: 6 }}>Seu boleto está pronto</div>
                  <div style={{ fontSize: 13, color: '#475569', marginBottom: 10 }}>
                    R$ {brl(preco)}{pronto.vencimento ? ` · vence em ${pronto.vencimento.split('-').reverse().join('/')}` : ''}. O acesso é liberado quando o banco compensar e chega no seu e-mail.
                  </div>
                  {pronto.linha && (<>
                    <div style={{ fontFamily: 'monospace', fontSize: 12.5, wordBreak: 'break-all', background: '#f8fafc', border: '1px solid #e2e8f0', borderRadius: 8, padding: '8px 10px', marginBottom: 8 }}>{pronto.linha}</div>
                    <button onClick={() => navigator.clipboard?.writeText(pronto.linha).then(() => setCopiado(true)).catch(() => setCopiado(false))}
                      style={{ width: '100%', padding: 13, background: VERDE, color: 'white', border: 'none', borderRadius: 10, fontWeight: 800, fontSize: 15, cursor: 'pointer', marginBottom: 8 }}>
                      {copiado ? 'Linha digitável copiada ✓' : 'Copiar linha digitável'}
                    </button>
                  </>)}
                  <a href={pronto.link} target="_blank" rel="noopener noreferrer"
                    style={{ display: 'block', textAlign: 'center', padding: 12, border: `1px solid ${NAVY}`, borderRadius: 10, color: NAVY, fontWeight: 700, fontSize: 14, textDecoration: 'none' }}>
                    Abrir boleto em PDF
                  </a>
                </>
              ) : (
                <>
                  <div style={{ fontWeight: 800, fontSize: 15, color: '#0f172a', marginBottom: 6 }}>Falta só o cartão</div>
                  <div style={{ fontSize: 13, color: '#475569', marginBottom: 12 }}>O pagamento é feito na página segura do Asaas. Assim que aprovar, o acesso chega no seu e-mail.</div>
                  <a href={pronto.link} target="_blank" rel="noopener noreferrer"
                    style={{ display: 'block', textAlign: 'center', padding: 15, background: AZUL, color: 'white', borderRadius: 12, fontWeight: 800, fontSize: 16, textDecoration: 'none' }}>
                    Pagar {valorBotao} no cartão →
                  </a>
                </>
              )}
              <div style={{ fontSize: 12, color: '#64748b', textAlign: 'center', marginTop: 10 }}>Esta tela avisa sozinha quando o pagamento for confirmado.</div>
              {pronto.meio !== 'cartao_analise' && <button onClick={() => { setPronto(null); setCopiado(false); }}
                style={{ marginTop: 6, width: '100%', background: 'none', border: 'none', color: '#64748b', fontSize: 12, cursor: 'pointer', textDecoration: 'underline' }}>
                Prefiro pagar de outra forma
              </button>}
            </div>
          ) : (
            <div>
              {user ? (
                <div style={{ fontSize: 13, color: '#475569', marginBottom: 12 }}>Comprando como <strong>{user.email}</strong></div>
              ) : (<>
                <input type="text" placeholder="Nome completo" value={nome} onChange={(e) => setNome(e.target.value)} autoComplete="name" style={campo} />
                <input type="email" placeholder="E-mail (o acesso chega nele)" value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="email" inputMode="email" style={campo} />
                <input type="tel" placeholder="WhatsApp com DDD" value={tel} onChange={(e) => setTel(mascaraTel(e.target.value))} autoComplete="tel-national" inputMode="tel" style={campo} />
              </>)}
              <input type="text" placeholder="CPF" value={cpf} onChange={(e) => setCpf(mascaraCpf(e.target.value))} inputMode="numeric" style={campo} />

              {parcelas > 0 && (
                <div role="radiogroup" aria-label="Forma de pagamento" style={{ display: 'grid', gap: 8, margin: '4px 0 12px' }}>
                  {[
                    { k: 'cartao', t: 'Cartão de crédito', v: `${parcelas}x de R$ ${brl(totalCartao / parcelas)}`, d: 'Acesso na hora, assim que o cartão aprovar.' },
                    { k: 'boleto', t: 'Boleto à vista', v: `R$ ${brl(preco)}`, d: 'Acesso quando o banco compensar (1 a 3 dias úteis).' },
                  ].map((o) => (
                    <label key={o.k} style={{ display: 'flex', gap: 10, alignItems: 'flex-start', cursor: 'pointer', padding: '10px 12px', borderRadius: 10, border: `2px solid ${meio === o.k ? NAVY : '#e2e8f0'}`, background: meio === o.k ? corSuave(NAVY, '08') : 'white' }}>
                      <input type="radio" name="meio-rapido" checked={meio === o.k} onChange={() => setMeio(o.k)} style={{ marginTop: 3 }} />
                      <span style={{ flex: 1 }}>
                        <span style={{ display: 'flex', justifyContent: 'space-between', gap: 8, fontWeight: 700, fontSize: 14, color: '#0f172a' }}><span>{o.t}</span><span>{o.v}</span></span>
                        <span style={{ display: 'block', fontSize: 12, color: '#64748b', marginTop: 2 }}>{o.d}</span>
                      </span>
                    </label>
                  ))}
                </div>
              )}

              {meio === 'cartao' && parcelas > 0 && (
                <div style={{ border: '1px solid #e2e8f0', borderRadius: 12, padding: '12px 12px 4px', marginBottom: 12, background: '#f8fafc' }}>
                  <div style={{ fontSize: 12, fontWeight: 800, color: NAVY, textTransform: 'uppercase', letterSpacing: 0.6, marginBottom: 8 }}>Dados do cartão</div>
                  {user && <input type="tel" placeholder="WhatsApp com DDD" value={tel} onChange={(e) => setTel(mascaraTel(e.target.value))} autoComplete="tel-national" inputMode="tel" style={campo} />}
                  <input type="text" placeholder="Número do cartão" value={cartao.numero} onChange={(e) => mudaCartao('numero', mascaraCartao(e.target.value))} autoComplete="cc-number" inputMode="numeric" style={campo} />
                  <div style={{ display: 'flex', gap: 8 }}>
                    <input type="text" placeholder="Validade" value={cartao.validade} onChange={(e) => mudaCartao('validade', mascaraValidade(e.target.value))} autoComplete="cc-exp" inputMode="numeric" style={{ ...campo, flex: 1 }} />
                    <input type="text" placeholder="CVV" value={cartao.cvv} onChange={(e) => mudaCartao('cvv', soDigitos(e.target.value).slice(0, 4))} autoComplete="cc-csc" inputMode="numeric" style={{ ...campo, flex: 1 }} />
                  </div>
                  <input type="text" placeholder="Nome impresso no cartão" value={cartao.titular} onChange={(e) => mudaCartao('titular', e.target.value.toUpperCase())} autoComplete="cc-name" style={campo} />
                  <div style={{ display: 'flex', gap: 8 }}>
                    <input type="text" placeholder="CEP do titular" value={cartao.cep} onChange={(e) => mudaCartao('cep', mascaraCep(e.target.value))} autoComplete="postal-code" inputMode="numeric" style={{ ...campo, flex: 2 }} />
                    <input type="text" placeholder="Número" value={cartao.numero_endereco} onChange={(e) => mudaCartao('numero_endereco', e.target.value.slice(0, 10))} style={{ ...campo, flex: 1 }} />
                  </div>
                </div>
              )}

              <label style={{ display: 'flex', alignItems: 'flex-start', gap: 8, fontSize: 12.5, color: '#475569', cursor: 'pointer', marginBottom: 12 }}>
                <input type="checkbox" checked={aceite} onChange={(e) => setAceite(e.target.checked)} style={{ marginTop: 2, flexShrink: 0 }} />
                <span>
                  Li e aceito os <a href="/#/termos" target="_blank" rel="noopener noreferrer" style={{ color: AZUL }}>Termos de Uso</a>, a <a href="/#/privacidade" target="_blank" rel="noopener noreferrer" style={{ color: AZUL }}>Política de Privacidade</a> e o termo de contratação deste conteúdo.
                  <details style={{ marginTop: 4 }}>
                    <summary style={{ color: AZUL, cursor: 'pointer', fontWeight: 600 }}>Ver termo de contratação</summary>
                    <p style={{ margin: '6px 0 0', fontSize: 11.5, color: '#64748b', background: '#f8fafc', border: '1px solid #e2e8f0', borderRadius: 8, padding: '8px 10px', whiteSpace: 'pre-wrap' }}>{termoTexto}</p>
                  </details>
                </span>
              </label>

              {erro && (
                <div style={{ background: '#fef2f2', border: '1px solid #fecaca', borderRadius: 10, padding: '10px 12px', fontSize: 13, color: '#b91c1c', marginBottom: 10 }}>
                  {erro}
                  {erro.startsWith('Este e-mail já tem') && (
                    <button onClick={onEntrar} style={{ display: 'block', marginTop: 8, background: 'none', border: 'none', padding: 0, color: AZUL, fontWeight: 700, cursor: 'pointer', fontSize: 13 }}>Entrar na minha conta →</button>
                  )}
                </div>
              )}

              <button onClick={pagar} disabled={enviando}
                style={{ width: '100%', padding: 16, background: AZUL, color: 'white', border: 'none', borderRadius: 12, fontWeight: 900, fontSize: 16.5, cursor: enviando ? 'default' : 'pointer', opacity: enviando ? 0.7 : 1, boxShadow: `0 6px 18px ${corSuave(AZUL, '40')}` }}>
                {enviando ? (meio === 'cartao' && parcelas > 0 ? 'Processando o pagamento…' : 'Gerando o pagamento…') : `Pagar ${valorBotao} →`}
              </button>
              <div style={{ fontSize: 12, color: '#64748b', textAlign: 'center', marginTop: 10, lineHeight: 1.5 }}>
                🔒 Pagamento seguro processado pelo Asaas. Os dados do cartão não ficam guardados no BidPro. {user ? '' : 'Depois do pagamento você recebe no e-mail o acesso e cria a sua senha.'}
              </div>
              {!user && (
                <button onClick={onEntrar} style={{ marginTop: 8, width: '100%', background: 'none', border: 'none', color: '#475569', fontSize: 12.5, cursor: 'pointer' }}>
                  Já tenho conta no BidPro, entrar
                </button>
              )}
            </div>
          )}
        </div>
        <button onClick={onVerPagina} style={{ marginTop: 14, width: '100%', background: 'none', border: 'none', color: '#64748b', fontSize: 12.5, cursor: 'pointer', textDecoration: 'underline' }}>
          Ver a página completa do curso
        </button>
      </div>
    </div>
  );
}
