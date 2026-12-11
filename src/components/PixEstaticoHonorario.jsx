// HONORÁRIO ACIMA DO TETO DO BOLETO (11/12, dono): Pix estático da conta do BidPro, com o valor exato do saldo.
// A baixa não é na hora: o extrato do Banco Inter entra todo dia na conciliação e o sistema reconhece o crédito
// pelo valor exato (api/conciliacao-sync-cron.js → honorario_pix_conciliar). A tela diz isso com todas as letras,
// para o cliente não achar que o pagamento "não foi".
import React, { useEffect, useMemo, useState } from 'react';
import qrcode from 'qrcode-generator';
import { Loader2, Copy, CheckCircle2 } from 'lucide-react';
import { AZUL, VERDE } from '../utils/marca';

const fmtBRL = (v) => 'R$ ' + Number(v || 0).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

function QrSvg({ texto, tamanho = 210 }) {
  const qr = useMemo(() => {
    try {
      const q = qrcode(0, 'M');
      q.addData(texto);
      q.make();
      const n = q.getModuleCount();
      let d = '';
      for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) if (q.isDark(r, c)) d += `M${c + 2} ${r + 2}h1v1h-1z`;
      return { d, total: n + 4 };
    } catch (e) { console.error('[PixEstaticoHonorario] QR:', e?.message); return null; }
  }, [texto]);
  if (!qr) return null;
  return (
    <svg width={tamanho} height={tamanho} viewBox={`0 0 ${qr.total} ${qr.total}`} shapeRendering="crispEdges" role="img" aria-label="QR Code Pix"
      style={{ background: 'white', borderRadius: 12, border: '1px solid #e2e8f0' }}>
      <path d={qr.d} fill="#0f172a" />
    </svg>
  );
}

export default function PixEstaticoHonorario({ arrematacaoId, onGerado }) {
  const [estado, setEstado] = useState({ carregando: true, erro: '', pix: null });
  const [copiado, setCopiado] = useState(false);

  useEffect(() => {
    let vivo = true;
    (async () => {
      try {
        const r = await fetch('/api/honorario-pix', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ arrematacao_id: arrematacaoId }) });
        const j = await r.json().catch(() => ({}));
        if (!r.ok || !j?.copia_e_cola) throw new Error(j?.mensagem || j?.error || 'Não foi possível gerar o Pix agora.');
        if (vivo) { setEstado({ carregando: false, erro: '', pix: j }); onGerado?.(); }
      } catch (e) {
        if (vivo) setEstado({ carregando: false, erro: e.message, pix: null });
      }
    })();
    return () => { vivo = false; };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [arrematacaoId]);

  if (estado.carregando) return <div style={{ display: 'flex', justifyContent: 'center', padding: 20 }}><Loader2 size={22} style={{ animation: 'spin 1s linear infinite' }} /><style>{'@keyframes spin{to{transform:rotate(360deg);}}'}</style></div>;
  if (estado.erro) return <div style={{ fontSize: 13, color: '#991b1b', background: '#fee2e2', borderRadius: 10, padding: '10px 12px', lineHeight: 1.5 }}>{estado.erro}</div>;

  const { pix } = estado;
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 12, alignItems: 'stretch' }}>
      <div style={{ fontSize: 12.5, color: '#334155', background: '#f8fafc', border: '1px solid #e2e8f0', borderRadius: 10, padding: '10px 12px', lineHeight: 1.6 }}>
        Pague <strong>{fmtBRL(pix.valor)}</strong> por Pix para a conta do <strong>{pix.favorecido}</strong> ({pix.banco}).
        Use o QR Code ou o copia e cola abaixo: o valor já vem preenchido. <strong>Pague o valor exato, numa transferência só</strong> — é por ele que o sistema reconhece o seu pagamento.
      </div>
      <div style={{ display: 'flex', justifyContent: 'center' }}><QrSvg texto={pix.copia_e_cola} /></div>
      <div>
        <div style={{ fontSize: 11, fontWeight: 700, color: '#64748b', marginBottom: 3 }}>Pix copia e cola</div>
        <div style={{ display: 'flex', gap: 6 }}>
          <input readOnly value={pix.copia_e_cola} style={{ flex: 1, minWidth: 0, padding: '9px 11px', border: '1px solid #e2e8f0', borderRadius: 8, fontFamily: 'monospace', fontSize: 11.5 }} />
          <button onClick={() => { navigator.clipboard?.writeText(pix.copia_e_cola); setCopiado(true); setTimeout(() => setCopiado(false), 2000); }}
            style={{ padding: '0 12px', border: `1px solid ${AZUL}`, background: 'white', color: AZUL, borderRadius: 8, cursor: 'pointer', fontWeight: 700, fontSize: 12, display: 'flex', alignItems: 'center', gap: 4 }}>
            <Copy size={13} /> {copiado ? 'Copiado' : 'Copiar'}
          </button>
        </div>
        <div style={{ fontSize: 11.5, color: '#64748b', marginTop: 6 }}>Chave Pix: <strong>{pix.chave}</strong></div>
      </div>
      <div style={{ display: 'flex', gap: 8, fontSize: 12, color: VERDE, lineHeight: 1.55 }}>
        <CheckCircle2 size={16} style={{ flexShrink: 0, marginTop: 1 }} />
        <span>A confirmação não é imediata: conferimos o extrato da conta uma vez por dia. Assim que o crédito aparecer, a baixa é feita e você recebe o recibo por e-mail.</span>
      </div>
    </div>
  );
}
