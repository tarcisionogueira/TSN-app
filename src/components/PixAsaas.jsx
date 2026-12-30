import React, { useCallback, useEffect, useRef, useState } from 'react';
import qrcode from 'qrcode-generator';
import { Loader2, Copy } from 'lucide-react';
import { AZUL } from '../utils/marca';

const fmtBRL = (v) => 'R$ ' + Number(v || 0).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const svgDoQr = (texto) => {
  try { const qr = qrcode(0, 'M'); qr.addData(texto); qr.make(); return qr.createSvgTag({ cellSize: 4, margin: 8, scalable: true }); }
  catch (e) { console.error('[PixAsaas] QR', e?.message); return ''; }
};

/**
 * PIX SEM TAXA PELO ASAAS (30/12, dono). A conferência só começa quando a pessoa gera o Pix: de 30 em 30 s, por 10 min,
 * e para sozinha. Quem paga depois disso recebe baixa pelo webhook, ou na hora pelo botão "Já paguei".
 * `onFalha` leva à reserva (Pix/boleto do Banco Inter).
 */
export default function PixAsaas({ cobrancaId, valor, onPago, onFalha }) {
  const [pix, setPix] = useState(null);
  const [ocupado, setOcupado] = useState(false);
  const [aviso, setAviso] = useState('');
  const [falhou, setFalhou] = useState(false);
  const [copiado, setCopiado] = useState(false);
  const [encerrada, setEncerrada] = useState(false);
  const pagoRef = useRef(false);

  const chamar = useCallback(async (corpo) => {
    const r = await fetch('/api/pix-asaas', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ cobranca_id: cobrancaId, ...corpo }) });
    const j = await r.json().catch(() => ({}));
    if (!r.ok || !j.pix) throw Object.assign(new Error(j.error || `Erro ${r.status}`), { indisponivel: !!j.indisponivel });
    return j.pix;
  }, [cobrancaId]);

  const conferir = useCallback(async (manual = false) => {
    const p = await chamar({ acao: 'conferir', manual });
    if (p.pago) { if (!pagoRef.current) { pagoRef.current = true; onPago?.(); } return true; }
    if (p.encerrada) setEncerrada(true);
    return false;
  }, [chamar, onPago]);

  useEffect(() => {
    if (!pix || encerrada) return undefined;
    const tentar = () => { conferir().catch((e) => console.warn('[PixAsaas] consulta', e?.message)); };
    const t = setInterval(() => {
      if (Date.now() > Date.parse(pix.conferir_ate)) { setEncerrada(true); return; }
      tentar();
    }, (pix.intervalo_s || 30) * 1000);
    // No celular a pessoa sai para o app do banco e o relógio da página para: confere assim que ela volta.
    const aoVoltar = () => { if (document.visibilityState === 'visible') tentar(); };
    document.addEventListener('visibilitychange', aoVoltar);
    return () => { clearInterval(t); document.removeEventListener('visibilitychange', aoVoltar); };
  }, [pix, encerrada, conferir]);

  const gerar = async () => {
    setOcupado(true); setAviso(''); setFalhou(false);
    try { setPix(await chamar({ acao: 'gerar' })); setEncerrada(false); }
    catch (e) { setAviso(e.message); setFalhou(e.indisponivel || e instanceof TypeError); }
    finally { setOcupado(false); }
  };
  const jaPaguei = async () => {
    setOcupado(true); setAviso('');
    try { if (!await conferir(true)) setAviso('Ainda não localizamos o pagamento. Se você acabou de pagar, aguarde meio minuto e toque de novo.'); }
    catch (e) { setAviso(e.message); }
    finally { setOcupado(false); }
  };
  const copiar = async () => {
    try { await navigator.clipboard.writeText(pix.copia_e_cola); setCopiado(true); setTimeout(() => setCopiado(false), 2000); }
    catch (e) { console.warn('[PixAsaas] copiar', e?.message); setAviso('Não consegui copiar. Selecione o código e copie.'); }
  };

  const botao = { width: '100%', padding: 13, background: AZUL, color: 'white', border: 'none', borderRadius: 10, fontWeight: 800, fontSize: 14.5, cursor: ocupado ? 'default' : 'pointer', opacity: ocupado ? 0.7 : 1 };
  const reserva = falhou && onFalha && (
    <button onClick={onFalha} style={{ ...botao, background: 'white', color: AZUL, border: `1px solid ${AZUL}`, fontSize: 13.5, opacity: 1, cursor: 'pointer' }}>Pagar com o Pix do Banco Inter</button>
  );
  const alerta = aviso && <div role="alert" style={{ fontSize: 12.5, color: '#b45309', fontWeight: 600 }}>{aviso}</div>;

  if (!pix) {
    return (
      <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
        <div style={{ fontSize: 12.5, color: '#475569', lineHeight: 1.5 }}>Pague <strong>{fmtBRL(valor)}</strong> por Pix. A confirmação aparece aqui, sem precisar enviar comprovante.</div>
        {alerta}
        <button onClick={gerar} disabled={ocupado} style={botao}>{ocupado ? 'Gerando…' : 'Gerar Pix'}</button>
        {reserva}
      </div>
    );
  }
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
      <div style={{ fontSize: 13, color: '#334155' }}>Valor: <strong>{fmtBRL(pix.valor)}</strong></div>
      <div role="img" aria-label="QR Code do Pix" style={{ width: 200, height: 200, margin: '0 auto' }} dangerouslySetInnerHTML={{ __html: svgDoQr(pix.copia_e_cola) }} />
      <div style={{ display: 'flex', gap: 6 }}>
        <input readOnly aria-label="Pix copia e cola" value={pix.copia_e_cola} onFocus={(e) => e.target.select()} style={{ flex: 1, minWidth: 0, padding: '9px 11px', border: '1px solid #e2e8f0', borderRadius: 8, fontFamily: 'monospace', fontSize: 11 }} />
        <button onClick={copiar} style={{ padding: '0 12px', border: `1px solid ${AZUL}`, background: 'white', color: AZUL, borderRadius: 8, cursor: 'pointer', fontWeight: 700, fontSize: 12, display: 'flex', alignItems: 'center', gap: 4 }}><Copy size={13} /> {copiado ? 'Copiado' : 'Copiar'}</button>
      </div>
      {encerrada
        ? <div style={{ fontSize: 12.5, color: '#475569' }}>Você ainda pode pagar com este código hoje. Se já pagou, toque no botão abaixo.</div>
        : <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12, color: '#64748b' }}><Loader2 size={12} style={{ animation: 'spin 1.5s linear infinite' }} /> Aguardando o pagamento. A confirmação leva até 30 segundos.</div>}
      {alerta}
      <button onClick={jaPaguei} disabled={ocupado} style={{ ...botao, background: 'white', color: AZUL, border: `1px solid ${AZUL}` }}>{ocupado ? 'Conferindo…' : 'Já paguei'}</button>
      <style>{'@keyframes spin{to{transform:rotate(360deg);}}'}</style>
    </div>
  );
}
