import React, { useEffect, useState } from 'react';
import { useParams } from 'react-router-dom';
import { CheckCircle2, Loader2, AlertCircle, ShieldCheck } from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import PagamentoServico from '../components/PagamentoServico';
import BoletoMp from '../components/BoletoMp';
import PixBoletoInter from '../components/PixBoletoInter';
import PixAsaas from '../components/PixAsaas';
import DadosNotaFiscal from '../components/DadosNotaFiscal';
import { textoParcelamento } from '../utils/parcelamento';
import TermoAceiteCobranca from '../components/TermoAceiteCobranca';
import { AZUL, VERDE } from '../utils/marca';
import { mpDesligado } from '../utils/gatewayPrincipal';

const fmtBRL = v => 'R$ ' + Number(v || 0).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

// Checkout de uma cobrança avulsa (17/09) — mesmo modelo do honorário de êxito
// (src/pages/PagarHonorario.jsx): página própria (Transparente), sem exigir login (o link
// pode ir a alguém sem conta no sistema). Dados vêm de /api/cobranca-avulsa-info (público,
// service key, só os campos que a tela precisa) em vez do supabase-js client.
export default function CobrarAvulso() {
  const { cobrancaId } = useParams();
  const { user } = useAuth();
  const [cob, setCob] = useState(null);
  const [erro, setErro] = useState('');
  const [carregando, setCarregando] = useState(true);
  const [pago, setPago] = useState(false);
  const [email, setEmail] = useState('');
  // 'inter' (Pix/boleto do Banco Inter, padrão) · 'cartao' (Mercado Pago) · 'mp' (reserva: Pix/boleto do MP).
  // 11/12 (dono): com a chave do Admin em Asaas, o padrão vira 'boleto' (Asaas, MP de reserva) e o cartão abre no
  // Asaas; o Pix do Inter fica como 3ª opção. Ordem antiga mantida quando o MP é o principal.
  const [forma, setForma] = useState('inter');
  const [asaasPrimeiro, setAsaasPrimeiro] = useState(false);
  useEffect(() => {
    let vivo = true;
    // Só troca o padrão se a pessoa ainda não escolheu outra forma enquanto a chave carregava.
    mpDesligado().then((v) => { if (vivo && v) { setAsaasPrimeiro(true); setForma((f) => (f === 'inter' ? 'boleto' : f)); } });
    return () => { vivo = false; };
  }, []);
  const [termoAceito, setTermoAceito] = useState(false);

  useEffect(() => {
    if (user?.email) setEmail(e => e || user.email);
  }, [user]);

  useEffect(() => {
    let cancel = false;
    (async () => {
      try {
        const res = await fetch(`/api/cobranca-avulsa-info?id=${encodeURIComponent(cobrancaId)}`);
        const data = await res.json().catch(() => ({}));
        if (cancel) return;
        if (!res.ok || !data?.id) { setErro('Esta cobrança não foi encontrada.'); setCarregando(false); return; }
        setCob(data);
        // Pré-preenche com o e-mail do destinatário informado pelo admin ao criar a
        // cobrança, se houver — continua editável (repasse a outra pessoa pagar).
        if (data.nf?.email) setEmail(e => e || data.nf.email);
        if (data.email_sugerido) setEmail(e => e || data.email_sugerido);
        setCarregando(false);
      } catch (e) {
        console.error('[CobrarAvulso] carregar cobrança falhou:', e?.message || e);
        if (!cancel) { setErro('Não foi possível carregar esta cobrança agora. Tente novamente em instantes.'); setCarregando(false); }
      }
    })();
    return () => { cancel = true; };
  }, [cobrancaId]);

  // Pix + Cartão combinado (18/09): depois que a parte em Pix compensa, o cartão precisa
  // cobrar o saldo ATUALIZADO — sempre lido do servidor (nunca calculado no front, mesmo
  // motivo do honorário de êxito em PagarHonorario.jsx).
  const recarregarSaldo = async () => {
    const res = await fetch(`/api/cobranca-avulsa-info?id=${encodeURIComponent(cobrancaId)}`);
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data?.id) throw new Error('não foi possível atualizar o saldo');
    setCob(data);
    return Number(data.saldo_restante) || 0;
  };

  const wrap = { minHeight: '100vh', background: '#f8fafc', display: 'flex', flexDirection: 'column', alignItems: 'center', padding: '32px 16px' };
  const card = { background: 'white', borderRadius: 16, padding: '28px 24px', boxShadow: '0 4px 24px rgba(0,0,0,0.08)', maxWidth: 460, width: '100%' };

  if (carregando) {
    return (
      <div style={wrap}>
        <div style={{ ...card, textAlign: 'center', color: '#64748b' }}>
          <Loader2 size={28} style={{ animation: 'spin 1s linear infinite', color: AZUL }} />
          <div style={{ marginTop: 12 }}>Carregando...</div>
          <style>{`@keyframes spin{to{transform:rotate(360deg);}}`}</style>
        </div>
      </div>
    );
  }

  if (erro) {
    return (
      <div style={wrap}>
        <div style={{ ...card, textAlign: 'center' }}>
          <AlertCircle size={32} color="#dc2626" style={{ margin: '0 auto 12px' }} />
          <div style={{ color: '#dc2626', fontWeight: 700 }}>{erro}</div>
        </div>
      </div>
    );
  }

  const jaPaga = pago || cob.status === 'paga';
  if (jaPaga) {
    return (
      <div style={wrap}>
        <div style={{ ...card, textAlign: 'center' }}>
          <CheckCircle2 size={48} color={VERDE} style={{ margin: '0 auto 16px' }} />
          <div style={{ fontSize: 19, fontWeight: 800, color: VERDE }}>Pagamento confirmado!</div>
          <div style={{ fontSize: 13, color: '#64748b', marginTop: 8 }}>Obrigado. A equipe já foi avisada.</div>
        </div>
      </div>
    );
  }

  if (cob.status === 'cancelada') {
    return (
      <div style={wrap}>
        <div style={{ ...card, textAlign: 'center' }}>
          <AlertCircle size={32} color="#94a3b8" style={{ margin: '0 auto 12px' }} />
          <div style={{ color: '#64748b', fontWeight: 700 }}>Esta cobrança foi cancelada.</div>
        </div>
      </div>
    );
  }

  return (
    <div style={wrap}>
      <div style={{ ...card, display: 'flex', flexDirection: 'column', gap: 16 }}>
        {cob.termo ? (
          // MESMO LAYOUT DO FECHAMENTO TRADICIONAL DA ASSESSORIA (05/11, dono — Checkout.jsx): título curto, preço em
          // destaque, faixa âmbar de honorários. A descrição longa não vai no topo; o detalhe está no termo.
          <div>
            <h2 style={{ margin: '0 0 4px', fontWeight: 900, fontSize: 22, color: '#111111' }}>{cob.termo.titulo}</h2>
            <p style={{ margin: '0 0 12px', color: '#64748b', fontSize: 15 }}>
              <strong style={{ color: '#111111', fontSize: 28 }}>{fmtBRL(cob.saldo_restante ?? cob.valor)}</strong>
              {(cob.parcelas_max || 12) > 1 ? ` ${textoParcelamento(cob.parcelas_max, cob.parcelas_sem_juros)} no cartão` : ''}
            </p>
            {cob.subtitulo && (
              <div style={{ background: '#fef3c7', color: '#d97706', fontSize: 13, fontWeight: 700, padding: '8px 12px', borderRadius: 8 }}>{cob.subtitulo}</div>
            )}
          </div>
        ) : (
        <div style={{ textAlign: 'center' }}>
          <div style={{ fontWeight: 800, fontSize: 18, color: '#0f172a' }}>{cob.descricao}</div>
          <div style={{ fontSize: 12, color: '#64748b', marginTop: 4 }}>BidPro Brasil</div>
        </div>
        )}

        {cob.valor_pago_pix > 0 && (
          <div style={{ background: '#f0fdf4', border: '1px solid #bbf7d0', borderRadius: 10, padding: '10px 14px', fontSize: 12, color: '#166534', textAlign: 'center' }}>
            Já recebemos <strong>{fmtBRL(cob.valor_pago_pix)}</strong> via Pix do total de {fmtBRL(cob.valor)}.
            O valor abaixo é o <strong>saldo restante</strong>.
          </div>
        )}

        {!cob.termo && <div style={{ textAlign: 'center', padding: '4px 0' }}>
          <div style={{ fontSize: 12, color: '#64748b' }}>Valor a pagar</div>
          <div style={{ fontSize: 32, fontWeight: 800, color: '#0f172a' }}>{fmtBRL(cob.saldo_restante ?? cob.valor)}</div>
        </div>}

        {/* TERMO DE ACEITE (05/11): cobrança com termo só mostra o pagamento depois do aceite registrado no servidor. */}
        {cob.termo && !cob.termo.aceito && !termoAceito ? (
          <TermoAceiteCobranca cobrancaId={cob.id} termo={cob.termo} onAceito={(em) => {
            setEmail(em); setTermoAceito(true);
            // Relê a cobrança: os dados da nota partem do que a pessoa acabou de informar no aceite.
            recarregarSaldo().catch((e) => console.error('[CobrarAvulso] recarregar após aceite', e?.message));
          }} />
        ) : (<>
        {cob.termo && (
          <div style={{ fontSize: 12, color: '#166534', background: '#f0fdf4', border: '1px solid #bbf7d0', borderRadius: 8, padding: '8px 10px', textAlign: 'center' }}>
            ✓ Termo aceito. Agora é só concluir o pagamento{(cob.parcelas_max || 12) > 1 ? ` — ${textoParcelamento(cob.parcelas_max, cob.parcelas_sem_juros)} no cartão` : ''}.
          </div>
        )}
        {/* DADOS DA NOTA FISCAL (07/11, dono): completos → resumo e o pagamento aparece direto; faltando → a pessoa
            completa antes. O e-mail da nota é o e-mail do pagamento. */}
        <DadosNotaFiscal key={cob.nf?.completo ? 'ok' : 'falta'} cobrancaId={cob.id} nf={cob.nf} emailSugerido={email} nomeSugerido={cob.nome_sugerido || ''}
          onSalvo={(nf) => { setCob((c) => ({ ...c, nf })); if (nf?.email) setEmail(nf.email); }} />

        {!cob.nf?.completo ? null : (
          <div style={{ borderTop: '1px solid #e2e8f0', paddingTop: 16 }}>
            <div style={{ fontSize: 13, fontWeight: 700, color: '#334155', marginBottom: 12 }}>{cob.meio === 'boleto' ? 'Pagamento por boleto' : 'Como você quer pagar?'}</div>
            {/* ORDEM DOS MEIOS (07/11, dono): Pix e boleto vão ao Banco Inter (cai na conta na hora, tarifa mínima);
                cartão vai ao Mercado Pago (com o Asaas de reserva dentro do próprio fluxo do cartão). O Pix/boleto do
                Mercado Pago só aparece se o Inter não emitir. Cobrança de cartório (meio='boleto') não tem cartão. */}
            {cob.meio !== 'boleto' && forma !== 'mp' && (
              <div style={{ display: 'flex', gap: 6, marginBottom: 12 }}>
                {(asaasPrimeiro ? [['boleto', 'Boleto'], ['cartao', 'Cartão de crédito'], ['pix', 'Pix']] : [['inter', 'Pix ou boleto'], ['cartao', 'Cartão de crédito']]).map(([v, l]) => (
                  <button key={v} onClick={() => setForma(v)}
                    style={{ flex: 1, minWidth: 0, padding: '8px', borderRadius: 8, border: `1px solid ${forma === v ? AZUL : '#e2e8f0'}`, background: forma === v ? AZUL : 'white', color: forma === v ? 'white' : '#475569', fontWeight: 700, fontSize: 12.5, cursor: 'pointer' }}>{l}</button>
                ))}
              </div>
            )}
            {/* 30/12 (dono): com o Asaas na frente, o Pix sai pela chave fixa do Asaas (sem taxa); o Inter fica de reserva. */}
            {forma === 'pix' && (
              <PixAsaas cobrancaId={cob.id} valor={cob.saldo_restante ?? cob.valor} onPago={() => setPago(true)} onFalha={() => setForma('inter')} />
            )}
            {forma === 'inter' && (
              <PixBoletoInter cobrancaId={cob.id} email={email} nomeSugerido={cob.nome_sugerido || ''} valor={cob.saldo_restante ?? cob.valor}
                dadosProntos={!!cob.nf?.completo}
                onPago={() => setPago(true)} onFalha={() => setForma('mp')} />
            )}
            {forma === 'boleto' && (
              <BoletoMp cobrancaId={cob.id} email={email} nomeSugerido={cob.nome_sugerido || ''} valor={cob.saldo_restante ?? cob.valor} nfPronto={!!cob.nf?.completo} />
            )}
            {forma === 'mp' && (cob.meio === 'boleto' ? (
              <BoletoMp cobrancaId={cob.id} email={email} nomeSugerido={cob.nome_sugerido || ''} valor={cob.saldo_restante ?? cob.valor} nfPronto={!!cob.nf?.completo} />
            ) : (
              <PagamentoServico
                servico={{ nome: cob.descricao, valor: cob.saldo_restante ?? cob.valor, proposito: 'cobranca_avulsa' }}
                extra={{ cobranca_id: cob.id, nf_ok: !!cob.nf?.completo }}
                email={email}
                parcelasSemJuros={cob.parcelas_sem_juros || 1}
                parcelasMax={cob.parcelas_max || 12}
                embutido
                onPago={() => setPago(true)}
                permitirSplit
                recarregarSaldo={recarregarSaldo}
              />
            ))}
            {forma === 'cartao' && (
              <PagamentoServico
                servico={{ nome: cob.descricao, valor: cob.saldo_restante ?? cob.valor, proposito: 'cobranca_avulsa' }}
                extra={{ cobranca_id: cob.id, nf_ok: !!cob.nf?.completo }}
                email={email}
                parcelasSemJuros={cob.parcelas_sem_juros || 1}
                parcelasMax={cob.parcelas_max || 12}
                embutido
                soCartao
                onPago={() => setPago(true)}
              />
            )}
            {forma === 'mp' && cob.meio !== 'boleto' && (
              <button onClick={() => setForma('inter')} style={{ marginTop: 10, background: 'none', border: 'none', color: AZUL, fontSize: 12.5, fontWeight: 700, cursor: 'pointer', padding: 0 }}>
                ← Voltar ao Pix/boleto do Banco Inter
              </button>
            )}
          </div>
        )}
        </>)}

        <div style={{ display: 'flex', alignItems: 'center', gap: 6, justifyContent: 'center', fontSize: 10.5, color: '#94a3b8' }}>
          <ShieldCheck size={12} /> {forma === 'inter' ? 'Pix e boleto emitidos pelo Banco Inter' : asaasPrimeiro ? 'Pagamento processado pelo Asaas' : 'Pagamento processado pelo Mercado Pago'}
        </div>
      </div>
    </div>
  );
}
