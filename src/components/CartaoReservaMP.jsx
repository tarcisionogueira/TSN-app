/**
 * CartaoReservaMP — o Asaas recusou o cartão e a MESMA tela passa a cobrar pelo Mercado Pago (13/12, dono:
 * "no cartão, se não passar no Asaas, ele deve direcionar ao Mercado Pago automaticamente, sem sair da plataforma").
 *
 * Número, validade e CVV vão em campos seguros do MP montados no nosso layout (exigência de PCI do MP: o número
 * não pode passar pelo nosso JavaScript), por isso a pessoa digita esses três de novo. Nome, CPF, preço e parcelas
 * já vêm da tentativa anterior. Cobra a compra pendente (`compraId`) pelo mesmo total e nas mesmas parcelas.
 */
import { useState } from 'react';
import { apiCall } from '../utils/apiCall';
import { useCartaoSeguroMP } from '../utils/cartaoSeguroMP';
import { ESTILO_CAMPO } from './CamposCartaoAsaas';
import { AZUL, NAVY, corSuave } from '../utils/marca';

const PK = import.meta.env.VITE_MP_PUBLIC_KEY || '';
const brl = (v) => Number(v).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

const RECUSA_MP = {
  cc_rejected_insufficient_amount: 'o cartão não tem limite suficiente',
  cc_rejected_bad_filled_security_code: 'o código de segurança (CVV) não confere',
  cc_rejected_bad_filled_date: 'a validade não confere',
  cc_rejected_bad_filled_card_number: 'o número do cartão não confere',
  cc_rejected_call_for_authorize: 'o banco pede que você autorize a compra (ligue para o banco e tente de novo)',
  cc_rejected_high_risk: 'a análise de segurança não aprovou',
  cc_rejected_card_disabled: 'o cartão está bloqueado ou inativo',
  cc_rejected_duplicated_payment: 'já existe um pagamento igual em andamento',
};

const caixa = { ...ESTILO_CAMPO, height: 46, padding: '0 12px', display: 'flex', alignItems: 'center' };

export default function CartaoReservaMP({ compraId, parcelas, totalCartao, titular: titularInicial, cpf, descricao, onPago, onAnalise, onDesistir }) {
  const cartao = useCartaoSeguroMP(true, 'reserva-mp');
  const [titular, setTitular] = useState(titularInicial || '');
  const [enviando, setEnviando] = useState(false);
  const [erro, setErro] = useState('');
  const n = Math.max(1, Number(parcelas) || 1);
  const valorLabel = n > 1 ? `${n}x de R$ ${brl(totalCartao / n)}` : `R$ ${brl(totalCartao)}`;

  async function pagar() {
    setErro('');
    if (String(titular).trim().split(/\s+/).length < 2) { setErro('Digite o nome impresso no cartão.'); return; }
    setEnviando(true);
    try {
      const token = await cartao.tokenizar({ cardholderName: titular.trim(), cpf });
      const bin = cartao.bin || token?.first_six_digits || '';
      // Bandeira pelo BIN na API do MP (`bins=`, plural: com `bin=` o filtro é ignorado — ver PagamentoServico).
      let metodoPagamentoId = null;
      try {
        const r = await fetch(`https://api.mercadopago.com/v1/payment_methods/search?bins=${bin}&processing_mode=aggregator&public_key=${PK}`);
        if (!r.ok) throw new Error(`payment_methods HTTP ${r.status}`);
        const lista = (await r.json())?.results || [];
        metodoPagamentoId = lista.find((x) => x?.payment_type_id === 'credit_card' && (x?.status || 'active') === 'active')?.id || null;
      } catch (e) { console.error('[reserva-mp] bandeira:', e?.message || e); }
      if (!metodoPagamentoId) throw new Error('Não conseguimos reconhecer este cartão como cartão de CRÉDITO. Confira o número ou use outro cartão.');

      const res = await apiCall('/api/mp-checkout', {
        method: 'POST',
        body: JSON.stringify({
          proposito: 'produto_rapido', compra_id: compraId,
          valor: totalCartao, descricao: descricao || 'Produto BidPro', email: 'definido-pelo-servidor@bidpro',
          metodoPagamento: 'credit_card',
          dadosCartao: { token: token.id, parcelas: n, metodoPagamentoId, bin: /^\d{6,8}$/.test(bin) ? bin : undefined },
          deviceId: typeof window !== 'undefined' ? window.MP_DEVICE_SESSION_ID || undefined : undefined,
        }),
      });
      const j = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(j?.error || 'Não foi possível processar o pagamento. Tente de novo.');
      if (j.jaTem || j.status === 'approved') { onPago?.(); return; }
      if (['in_process', 'authorized', 'pending'].includes(j.status)) { onAnalise?.(); return; }
      const motivo = RECUSA_MP[j.statusDetalhe];
      throw new Error(`O Mercado Pago também não aprovou este cartão${motivo ? `: ${motivo}` : ''}. Tente outro cartão ou pague por boleto.`);
    } catch (e) {
      setErro(e?.message || 'Não foi possível processar o pagamento.');
    } finally { setEnviando(false); }
  }

  return (
    <div>
      <div style={{ background: corSuave(AZUL, '0d'), border: `1px solid ${corSuave(AZUL, '40')}`, borderRadius: 12, padding: '12px 14px', fontSize: 13.5, color: '#1e3a8a', lineHeight: 1.55, marginBottom: 12 }}>
        <strong>Vamos tentar por outro processador.</strong> O primeiro processador não aprovou o cartão. Nada foi cobrado.
        Digite de novo o número, a validade e o CVV: o pagamento segue pelo Mercado Pago, aqui mesmo, no mesmo valor.
      </div>
      <div style={{ border: '1px solid #e2e8f0', borderRadius: 12, padding: 12, marginBottom: 12 }}>
        <div style={{ fontSize: 12, fontWeight: 800, color: NAVY, textTransform: 'uppercase', letterSpacing: 0.6, marginBottom: 8 }}>Dados do cartão</div>
        <div id={cartao.ids.numero} style={caixa} />
        <div style={{ display: 'flex', gap: 8 }}>
          <div id={cartao.ids.validade} style={{ ...caixa, flex: 1 }} />
          <div id={cartao.ids.cvv} style={{ ...caixa, flex: 1 }} />
        </div>
        <input type="text" placeholder="Nome impresso no cartão" value={titular} onChange={(e) => setTitular(e.target.value.toUpperCase())} autoComplete="cc-name" style={{ ...ESTILO_CAMPO, marginBottom: 0 }} />
        {!cartao.pronto && !cartao.erroSdk && <div style={{ fontSize: 12, color: '#64748b', marginTop: 8 }}>Carregando os campos seguros do cartão…</div>}
        {cartao.erroSdk && <div style={{ fontSize: 12.5, color: '#b91c1c', marginTop: 8 }}>{cartao.erroSdk}</div>}
      </div>
      {erro && <div style={{ background: '#fef2f2', border: '1px solid #fecaca', borderRadius: 10, padding: '10px 12px', fontSize: 13, color: '#b91c1c', marginBottom: 10 }}>{erro}</div>}
      <button onClick={pagar} disabled={enviando || !cartao.pronto}
        style={{ width: '100%', padding: 16, background: AZUL, color: 'white', border: 'none', borderRadius: 12, fontWeight: 900, fontSize: 16.5, cursor: enviando ? 'default' : 'pointer', opacity: enviando || !cartao.pronto ? 0.7 : 1 }}>
        {enviando ? 'Processando o pagamento…' : `Pagar ${valorLabel} →`}
      </button>
      <div style={{ fontSize: 12, color: '#64748b', textAlign: 'center', marginTop: 10, lineHeight: 1.5 }}>
        🔒 Pagamento seguro processado pelo Mercado Pago. Os dados do cartão não ficam guardados no BidPro.
      </div>
      {onDesistir && (
        <button onClick={onDesistir} style={{ marginTop: 6, width: '100%', background: 'none', border: 'none', color: '#64748b', fontSize: 12.5, cursor: 'pointer', textDecoration: 'underline' }}>
          Prefiro pagar por boleto ou usar outro cartão
        </button>
      )}
    </div>
  );
}
