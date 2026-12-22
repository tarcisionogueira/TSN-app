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
import CartaoReservaMP from './CartaoReservaMP';
import CamposCartaoAsaas, { CARTAO_VAZIO, ESTILO_CAMPO, cartaoParaEnvio, erroCartao, mascaraTel, soDigitos, textoRecusa } from './CamposCartaoAsaas';
import { cartaoCursoParcelado } from '../utils/taxaHonorario.js';

const brl = (v) => Number(v).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const mascaraCpf = (s) => soDigitos(s).slice(0, 11).replace(/(\d{3})(\d)/, '$1.$2').replace(/(\d{3})(\d)/, '$1.$2').replace(/(\d{3})(\d{1,2})$/, '$1-$2');

export default function CheckoutRapido({
  tipo, id, produto, preco, precoCheio, parcelas, totalCartao, restante, user, nomePerfil,
  extras, refCod, termoTexto, termoVersao, onPago, onVerPagina, onEntrar, rotuloVoltar = 'Ver a página completa do curso',
  inclui = [], garantiaDias = null, meioInicial = null,
}) {
  // `parcelas` = MÁXIMO de parcelas (1 em produto sem parcelamento); `parcelado` só quando há mais de uma.
  // 18/12 (dono): a pessoa escolhe em quantas vezes (1x até o máximo); o servidor recalcula pela mesma regra.
  const parcelado = parcelas > 1;
  const [nParc, setNParc] = useState(parcelas > 1 ? parcelas : 1);
  const opcaoCartao = (n) => (parcelado ? cartaoCursoParcelado(preco, n, parcelas, produto?.cartao_acrescimo_pct) : { parcelas: 1, total: totalCartao, parcela: totalCartao });
  const escolha = opcaoCartao(nParc);
  const [nome, setNome] = useState(nomePerfil || '');
  const [email, setEmail] = useState('');
  const [tel, setTel] = useState('');
  const [cpf, setCpf] = useState('');
  const [aceite, setAceite] = useState(false);
  const [meio, setMeio] = useState(meioInicial && parcelas > 0 ? meioInicial : parcelas > 0 ? 'cartao' : 'boleto');
  const [enviando, setEnviando] = useState(false);
  const [erro, setErro] = useState('');
  const [pronto, setPronto] = useState(null); // { compraId, meio, link, linha, vencimento, pix }
  const [copiado, setCopiado] = useState(false);
  const [pago, setPago] = useState(false);
  // Cartão digitado aqui (13/12, dono): vai direto ao Asaas pelo servidor, sem abrir a fatura do Asaas.
  const [cartao, setCartao] = useState(CARTAO_VAZIO);
  // Cartão recusado no Asaas → a mesma compra é cobrada pelo Mercado Pago, nesta tela (13/12, dono).
  const [reserva, setReserva] = useState(null); // { compraId, parcelas, totalCartao, titular }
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
      const ec = erroCartao(cartao);
      if (ec) { setErro(ec); return; }
    }
    setEnviando(true);
    trackCheckoutIniciado(produto?.titulo || `${tipo} ${id}`, preco);
    try {
      const comum = {
        produto_tipo: tipo, produto_id: id, ref: refCod || '', extras, meio: parcelas > 0 ? meio : undefined, cpf: soDigitos(cpf), atrib: atribuicaoParaCompra(),
        ...(comCartao ? { cartao: cartaoParaEnvio(cartao), parcelas: escolha.parcelas } : {}),
      };
      const corpo = user
        ? { action: 'criar_cobranca_avulsa', ...comum, nome: nomePerfil || nome, email: user.email, ...(soDigitos(tel) ? { telefone: soDigitos(tel) } : {}) }
        : { action: 'checkout_rapido', ...comum, nome, email: email.trim().toLowerCase(), telefone: soDigitos(tel), aceite: true, termos_versao: termoVersao, valor_exibido: preco };
      const r = await apiCall('/api/asaas', { method: 'POST', body: JSON.stringify(corpo) });
      const j = await r.json().catch(() => ({}));
      if (j?.error === 'entrar_para_pagar') { setErro('Este e-mail já tem conta no BidPro. Entre com a sua senha para pagar.'); return; }
      if (j?.error === 'cartao_recusado') {
        if (j.compra_id) {
          console.warn('[checkout-rapido] Asaas recusou o cartão, indo para o Mercado Pago:', j.motivo);
          setReserva({ compraId: j.compra_id, parcelas: Number(j.parcelas) || escolha.parcelas, totalCartao: Number(j.totalCartao) || escolha.total, titular: cartao.titular });
          setCartao(CARTAO_VAZIO);
          return;
        }
        setCartao((c) => ({ ...c, cvv: '' }));
        setErro(textoRecusa(j.motivo));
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
        setCartao(CARTAO_VAZIO);
        setPago(true); if (user) onPagoRef.current?.();
        return;
      }
      if (comCartao && j.compra_id) {   // aprovado depois (análise do emissor): a tela avisa sozinha
        setCartao(CARTAO_VAZIO);
        setPronto({ compraId: j.compra_id, meio: 'cartao_analise' });
        return;
      }
      if (!j.linkPagamento) throw new Error('Não foi possível gerar o pagamento. Tente de novo.');
      setPronto({ compraId: j.compra_id, meio: j.meio, link: j.linkPagamento, linha: j.linhaDigitavel || null, vencimento: j.vencimento || null, pix: j.pix || null });
    } catch (e) {
      setErro(e?.message || 'Erro ao gerar o pagamento.');
    } finally { setEnviando(false); }
  }

  const campo = ESTILO_CAMPO;
  const valorCartao = escolha.parcelas > 1 ? `${escolha.parcelas}x de R$ ${brl(escolha.parcela)}` : `R$ ${brl(escolha.total)}`;
  const maxCartao = opcaoCartao(parcelas);
  const valorBotao = meio === 'cartao' && parcelas > 0 ? valorCartao : `R$ ${brl(preco)}`;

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
            {parcelado && <span style={{ fontSize: 13, color: '#475569' }}>ou até {parcelas}x de R$ {brl(maxCartao.parcela)}</span>}
          </div>
          {restante && <div style={{ fontSize: 12.5, color: '#b45309', fontWeight: 700, marginBottom: 16 }}>Condição especial termina em {restante}</div>}
          {Array.isArray(inclui) && inclui.length > 0 && !pago && (
            <div style={{ background: '#f8fafc', border: '1px solid #e2e8f0', borderRadius: 12, padding: '12px 14px', marginBottom: 16 }}>
              <div style={{ fontSize: 12, fontWeight: 800, color: NAVY, textTransform: 'uppercase', letterSpacing: 0.6, marginBottom: 8 }}>O que você recebe</div>
              <ul style={{ margin: 0, padding: 0, listStyle: 'none', display: 'grid', gap: 6 }}>
                {inclui.map((t) => (
                  <li key={t} style={{ display: 'flex', gap: 8, fontSize: 13.5, color: '#0f172a', lineHeight: 1.45 }}>
                    <span style={{ color: VERDE, fontWeight: 900 }}>✓</span><span>{t}</span>
                  </li>
                ))}
              </ul>
              {garantiaDias > 0 && <div style={{ fontSize: 12.5, color: '#475569', marginTop: 10 }}>🛡️ Garantia incondicional de {garantiaDias} dias.</div>}
            </div>
          )}

          {pago ? (
            <div style={{ background: corSuave(VERDE, '14'), border: `1px solid ${corSuave(VERDE, '55')}`, borderRadius: 12, padding: 16, color: '#14532d', fontSize: 14.5, lineHeight: 1.6 }}>
              <strong>Pagamento confirmado!</strong><br />
              {user ? 'O acesso já está liberado na sua conta.' : 'Em instantes chega no seu e-mail o botão para criar a sua senha e acessar o curso.'}
            </div>
          ) : reserva && !pronto ? (
            <CartaoReservaMP compraId={reserva.compraId} parcelas={reserva.parcelas} totalCartao={reserva.totalCartao}
              titular={reserva.titular} cpf={soDigitos(cpf)} descricao={produto?.titulo}
              onPago={() => { setReserva(null); setPago(true); if (user) onPagoRef.current?.(); }}
              onAnalise={() => { setPronto({ compraId: reserva.compraId, meio: 'cartao_analise' }); setReserva(null); }}
              onDesistir={() => setReserva(null)} />
          ) : pronto ? (
            <div>
              {pronto.meio === 'cartao_analise' ? (
                <div style={{ background: '#fffbeb', border: '1px solid #fde68a', borderRadius: 12, padding: 14, fontSize: 14, color: '#92400e', lineHeight: 1.6 }}>
                  <strong>Pagamento em análise.</strong> O emissor do cartão está conferindo a compra. Assim que aprovar, o acesso chega no seu e-mail.
                </div>
              ) : pronto.meio === 'pix' ? (
                <div style={{ textAlign: 'center' }}>
                  <div style={{ fontWeight: 800, fontSize: 15, color: '#0f172a', marginBottom: 6 }}>Pague com Pix</div>
                  <div style={{ fontSize: 13, color: '#475569', marginBottom: 12 }}>R$ {brl(preco)}. {pronto.pix ? 'Abra o app do seu banco e leia o QR Code ou use o copia e cola.' : 'O QR Code está na página segura do Asaas.'}</div>
                  {pronto.pix ? (<>
                    {pronto.pix.imagem && <img src={`data:image/png;base64,${pronto.pix.imagem}`} alt="QR Code do Pix" width={200} height={200} style={{ display: 'block', margin: '0 auto 12px', border: '1px solid #e2e8f0', borderRadius: 12 }} />}
                    <div style={{ fontFamily: 'monospace', fontSize: 11.5, wordBreak: 'break-all', background: '#f8fafc', border: '1px solid #e2e8f0', borderRadius: 8, padding: '8px 10px', marginBottom: 8, textAlign: 'left' }}>{pronto.pix.copiaCola}</div>
                    <button onClick={() => navigator.clipboard?.writeText(pronto.pix.copiaCola).then(() => setCopiado(true)).catch(() => setCopiado(false))}
                      style={{ width: '100%', padding: 13, background: VERDE, color: 'white', border: 'none', borderRadius: 10, fontWeight: 800, fontSize: 15, cursor: 'pointer' }}>
                      {copiado ? 'Código Pix copiado ✓' : 'Copiar código Pix'}
                    </button>
                  </>) : (
                    <a href={pronto.link} target="_blank" rel="noopener noreferrer" style={{ display: 'block', padding: 15, background: AZUL, color: 'white', borderRadius: 12, fontWeight: 800, fontSize: 16, textDecoration: 'none' }}>Abrir o Pix →</a>
                  )}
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
                    { k: 'cartao', t: 'Cartão de crédito', v: valorCartao, d: 'Acesso na hora, assim que o cartão aprovar.' },
                    // Pix só no curso parcelável (22/12, PPA7D: "R$ 997 à vista, Pix ou boleto"); os demais produtos seguem como estavam.
                    ...(parcelado ? [{ k: 'pix', t: 'Pix à vista', v: `R$ ${brl(preco)}`, d: 'Acesso assim que o Pix for confirmado.' }] : []),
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

              {meio === 'cartao' && parcelado && (
                <label style={{ display: 'block', fontSize: 13, fontWeight: 700, color: '#0f172a', margin: '0 0 10px' }}>
                  Em quantas vezes?
                  <select value={nParc} onChange={(e) => setNParc(Number(e.target.value))} style={{ ...campo, marginTop: 6, fontWeight: 600 }}>
                    {Array.from({ length: parcelas }, (_, k) => k + 1).map((n) => {
                      const o = opcaoCartao(n);
                      return <option key={n} value={n}>{n === 1 ? `1x de R$ ${brl(o.total)} (à vista, sem juros)` : `${n}x de R$ ${brl(o.parcela)} (total R$ ${brl(o.total)})`}</option>;
                    })}
                  </select>
                </label>
              )}

              {meio === 'cartao' && parcelas > 0 && (
                <CamposCartaoAsaas cartao={cartao} onChange={setCartao} telefone={tel} onTelefone={user ? setTel : null} />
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
          {rotuloVoltar}
        </button>
      </div>
    </div>
  );
}
