/**
 * Campos do cartão digitado NA NOSSA TELA e cobrado direto no Asaas pelo servidor (13/12, dono: "todo pagamento
 * deve seguir esse layout, sem redirecionar a páginas externas"). Um componente só para todas as telas de
 * pagamento: produto, plano, troca de plano e cobranças. O número do cartão só passa pelo servidor a caminho
 * do Asaas (api/asaas.js → camposCartao): não é gravado nem logado.
 */
import { NAVY } from '../utils/marca';

export const soDigitos = (s) => String(s || '').replace(/\D/g, '');
const mascaraCartao = (s) => soDigitos(s).slice(0, 19).replace(/(\d{4})(?=\d)/g, '$1 ');
const mascaraValidade = (s) => { const d = soDigitos(s).slice(0, 4); return d.length > 2 ? `${d.slice(0, 2)}/${d.slice(2)}` : d; };
const mascaraCep = (s) => { const d = soDigitos(s).slice(0, 8); return d.length > 5 ? `${d.slice(0, 5)}-${d.slice(5)}` : d; };
export const mascaraTel = (s) => {
  const d = soDigitos(s).slice(0, 11);
  if (d.length <= 2) return d;
  if (d.length <= 7) return `(${d.slice(0, 2)}) ${d.slice(2)}`;
  return `(${d.slice(0, 2)}) ${d.slice(2, d.length - 4)}-${d.slice(-4)}`;
};

export const CARTAO_VAZIO = { numero: '', validade: '', cvv: '', titular: '', cep: '', numero_endereco: '' };

export const ESTILO_CAMPO = { width: '100%', padding: '13px 14px', marginBottom: 10, border: '1px solid #cbd5e1', borderRadius: 10, fontSize: 15, boxSizing: 'border-box', background: 'white' };

/** Primeira falha de formato, em português, ou null. O servidor confere de novo (inclusive o dígito do cartão). */
export function erroCartao(c) {
  if (soDigitos(c.numero).length < 13) return 'Confira o número do cartão.';
  if (soDigitos(c.validade).length !== 4) return 'Confira a validade do cartão (MM/AA).';
  if (soDigitos(c.cvv).length < 3) return 'Confira o código de segurança (CVV).';
  if (String(c.titular || '').trim().split(/\s+/).length < 2) return 'Digite o nome como está impresso no cartão.';
  if (soDigitos(c.cep).length !== 8) return 'Informe o CEP do titular do cartão.';
  if (!String(c.numero_endereco || '').trim()) return 'Informe o número do endereço.';
  return null;
}

/** O formato que api/asaas.js espera em `body.cartao`. */
export function cartaoParaEnvio(c) {
  const v = soDigitos(c.validade);
  return { numero: soDigitos(c.numero), mes: v.slice(0, 2), ano: v.slice(2), cvv: soDigitos(c.cvv), titular: c.titular.trim(), cep: soDigitos(c.cep), numero_endereco: c.numero_endereco.trim() };
}

/** Texto para a recusa do cartão devolvida pelo servidor (`error: 'cartao_recusado'`). */
export const textoRecusa = (motivo) => `O cartão não foi aprovado${motivo ? ` (${motivo})` : ''}. Confira os dados ou use outro cartão.`;

export default function CamposCartaoAsaas({ cartao, onChange, telefone, onTelefone }) {
  const muda = (k, v) => onChange({ ...cartao, [k]: v });
  const campo = ESTILO_CAMPO;
  return (
    <div style={{ border: '1px solid #e2e8f0', borderRadius: 12, padding: '12px 12px 4px', marginBottom: 12, background: '#f8fafc' }}>
      <div style={{ fontSize: 12, fontWeight: 800, color: NAVY, textTransform: 'uppercase', letterSpacing: 0.6, marginBottom: 8 }}>Dados do cartão</div>
      {onTelefone && <input type="tel" placeholder="WhatsApp com DDD" value={telefone} onChange={(e) => onTelefone(mascaraTel(e.target.value))} autoComplete="tel-national" inputMode="tel" style={campo} />}
      <input type="text" placeholder="Número do cartão" value={cartao.numero} onChange={(e) => muda('numero', mascaraCartao(e.target.value))} autoComplete="cc-number" inputMode="numeric" style={campo} />
      <div style={{ display: 'flex', gap: 8 }}>
        <input type="text" placeholder="Validade" value={cartao.validade} onChange={(e) => muda('validade', mascaraValidade(e.target.value))} autoComplete="cc-exp" inputMode="numeric" style={{ ...campo, flex: 1 }} />
        <input type="text" placeholder="CVV" value={cartao.cvv} onChange={(e) => muda('cvv', soDigitos(e.target.value).slice(0, 4))} autoComplete="cc-csc" inputMode="numeric" style={{ ...campo, flex: 1 }} />
      </div>
      <input type="text" placeholder="Nome impresso no cartão" value={cartao.titular} onChange={(e) => muda('titular', e.target.value.toUpperCase())} autoComplete="cc-name" style={campo} />
      <div style={{ display: 'flex', gap: 8 }}>
        <input type="text" placeholder="CEP do titular" value={cartao.cep} onChange={(e) => muda('cep', mascaraCep(e.target.value))} autoComplete="postal-code" inputMode="numeric" style={{ ...campo, flex: 2 }} />
        <input type="text" placeholder="Número" value={cartao.numero_endereco} onChange={(e) => muda('numero_endereco', e.target.value.slice(0, 10))} style={{ ...campo, flex: 1 }} />
      </div>
    </div>
  );
}
