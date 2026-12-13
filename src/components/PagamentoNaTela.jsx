/**
 * PagamentoNaTela — painel de pagamento DENTRO do BidPro (13/12, dono: "todo pagamento pelo Asaas ou Mercado
 * Pago deve seguir esse layout, sem redirecionar a páginas externas"). Cartão digitado aqui (cobrado no Asaas
 * pelo servidor) ou, quando o fluxo permite, PIX com QR e copia-e-cola na própria tela.
 *
 * Quem chama decide O QUE cobrar: `onCartao(cartao, telefone)` e `onPix()` devolvem a resposta do servidor
 * ({ pago, statusCartao, pix, error, motivo }). O painel cuida só da tela e dos estados.
 */
import { useState } from 'react';
import CamposCartaoAsaas, { CARTAO_VAZIO, cartaoParaEnvio, erroCartao, soDigitos, textoRecusa } from './CamposCartaoAsaas';
import { AZUL, NAVY, VERDE, corSuave } from '../utils/marca';

export default function PagamentoNaTela({ valorLabel, permitePix = false, onCartao, onPix, onPago, onAnalise, onCancelar, rodape }) {
  const [meio, setMeio] = useState('cartao');
  const [cartao, setCartao] = useState(CARTAO_VAZIO);
  const [tel, setTel] = useState('');
  const [enviando, setEnviando] = useState(false);
  const [erro, setErro] = useState('');
  const [pix, setPix] = useState(null);
  const [copiado, setCopiado] = useState(false);

  async function pagar() {
    setErro('');
    if (meio === 'cartao') {
      const ec = erroCartao(cartao);
      if (ec) { setErro(ec); return; }
    }
    setEnviando(true);
    try {
      const j = meio === 'cartao' ? await onCartao(cartaoParaEnvio(cartao), soDigitos(tel) || undefined) : await onPix();
      if (j?.desviado) return;   // quem chama levou a pessoa para outro processador (ex.: Mercado Pago na recusa)
      if (j?.error === 'cartao_recusado') { setCartao((c) => ({ ...c, cvv: '' })); setErro(textoRecusa(j.motivo)); return; }
      if (j?.error) throw new Error(j.mensagem || j.error);
      if (meio === 'cartao') {
        setCartao(CARTAO_VAZIO);
        if (j?.pago) onPago?.(j); else onAnalise?.(j);
        return;
      }
      if (j?.pago) { onPago?.(j); return; }
      if (!j?.pix?.copiaCola) throw new Error('Não foi possível gerar o PIX agora. Tente de novo.');
      setPix(j.pix);
    } catch (e) {
      setErro(e?.message || 'Não foi possível processar o pagamento.');
    } finally { setEnviando(false); }
  }

  if (pix) {
    return (
      <div style={{ textAlign: 'center' }}>
        <div style={{ fontWeight: 800, fontSize: 15, color: '#0f172a', marginBottom: 6 }}>Pague com PIX</div>
        <div style={{ fontSize: 13, color: '#475569', marginBottom: 12 }}>{valorLabel}. Abra o app do seu banco e leia o QR Code ou use o copia e cola.</div>
        {pix.imagem && <img src={`data:image/png;base64,${pix.imagem}`} alt="QR Code do PIX" width={200} height={200} style={{ display: 'block', margin: '0 auto 12px', border: '1px solid #e2e8f0', borderRadius: 12 }} />}
        <div style={{ fontFamily: 'monospace', fontSize: 11.5, wordBreak: 'break-all', background: '#f8fafc', border: '1px solid #e2e8f0', borderRadius: 8, padding: '8px 10px', marginBottom: 8, textAlign: 'left' }}>{pix.copiaCola}</div>
        <button onClick={() => navigator.clipboard?.writeText(pix.copiaCola).then(() => setCopiado(true)).catch(() => setCopiado(false))}
          style={{ width: '100%', padding: 13, background: VERDE, color: 'white', border: 'none', borderRadius: 10, fontWeight: 800, fontSize: 15, cursor: 'pointer', marginBottom: 8 }}>
          {copiado ? 'Código PIX copiado ✓' : 'Copiar código PIX'}
        </button>
        <div style={{ fontSize: 12, color: '#64748b' }}>Esta tela avisa sozinha quando o pagamento for confirmado.</div>
      </div>
    );
  }

  return (
    <div>
      {permitePix && (
        <div role="radiogroup" aria-label="Forma de pagamento" style={{ display: 'grid', gap: 8, marginBottom: 12 }}>
          {[{ k: 'cartao', t: 'Cartão de crédito', d: 'Liberado na hora, assim que o cartão aprovar.' }, { k: 'pix', t: 'PIX', d: 'QR Code e copia e cola aqui mesmo. Liberado assim que o banco confirmar.' }].map((o) => (
            <label key={o.k} style={{ display: 'flex', gap: 10, alignItems: 'flex-start', cursor: 'pointer', padding: '10px 12px', borderRadius: 10, border: `2px solid ${meio === o.k ? NAVY : '#e2e8f0'}`, background: meio === o.k ? corSuave(NAVY, '08') : 'white' }}>
              <input type="radio" name="meio-na-tela" checked={meio === o.k} onChange={() => { setMeio(o.k); setErro(''); }} style={{ marginTop: 3 }} />
              <span style={{ flex: 1 }}>
                <span style={{ display: 'block', fontWeight: 700, fontSize: 14, color: '#0f172a' }}>{o.t}</span>
                <span style={{ display: 'block', fontSize: 12, color: '#64748b', marginTop: 2 }}>{o.d}</span>
              </span>
            </label>
          ))}
        </div>
      )}
      {meio === 'cartao' && <CamposCartaoAsaas cartao={cartao} onChange={setCartao} telefone={tel} onTelefone={setTel} />}
      {erro && <div style={{ background: '#fef2f2', border: '1px solid #fecaca', borderRadius: 10, padding: '10px 12px', fontSize: 13, color: '#b91c1c', marginBottom: 10 }}>{erro}</div>}
      <button onClick={pagar} disabled={enviando}
        style={{ width: '100%', padding: 15, background: AZUL, color: 'white', border: 'none', borderRadius: 12, fontWeight: 900, fontSize: 16, cursor: enviando ? 'default' : 'pointer', opacity: enviando ? 0.7 : 1 }}>
        {enviando ? (meio === 'cartao' ? 'Processando o pagamento…' : 'Gerando o PIX…') : meio === 'cartao' ? `Pagar ${valorLabel} →` : 'Gerar PIX →'}
      </button>
      <div style={{ fontSize: 12, color: '#64748b', textAlign: 'center', marginTop: 10, lineHeight: 1.5 }}>
        🔒 Pagamento seguro processado pelo Asaas. Os dados do cartão não ficam guardados no BidPro.{rodape ? ` ${rodape}` : ''}
      </div>
      {onCancelar && (
        <button onClick={onCancelar} style={{ marginTop: 6, width: '100%', background: 'none', border: 'none', color: '#64748b', fontSize: 12.5, cursor: 'pointer', textDecoration: 'underline' }}>Voltar</button>
      )}
    </div>
  );
}
