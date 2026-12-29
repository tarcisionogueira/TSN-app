// CONTA ASAAS DO PARCEIRO (05/12 aviso; 11/12 cadastro pelo próprio parceiro, pedido do dono).
// Com conta Asaas cadastrada, as comissões de vendas pagas pelo Asaas caem na conta do parceiro na
// compensação (split), sem esperar o dia 10. Sem conta, o parceiro pode:
//   · informar o Wallet ID de uma conta que já tem, ou
//   · criar a conta pelo app (o servidor cria a subconta e grava a carteira sozinho).
// 13/12 (dono): o parceiro também TROCA a própria conta (ex.: de pessoa física para a da empresa). Conta criada pelo app
// vale na hora; Wallet ID informado volta para a conferência da equipe (ver api/asaas.js, `parceiro_carteira`, trocar).
// Leitura falhou = não mostra nada (nunca inventa estado).
import React, { useCallback, useEffect, useState } from 'react';
import { supabase } from '../utils/supabase';
import { apiCall } from '../utils/apiCall';
import ChecklistParceiroAsaas from './ChecklistParceiroAsaas';

const CAMPOS_CONTA = [
  // A conta é aberta no CNPJ validado do cadastro (dono, 11/12): nome e documento vêm do servidor, não daqui.
  ['celular', 'Celular com DDD', 'tel'],
  ['renda', 'Renda ou faturamento mensal (R$)', 'number'],
  ['cep', 'CEP', 'text'],
  ['endereco', 'Rua', 'text'],
  ['numero', 'Número', 'text'],
  ['complemento', 'Complemento (opcional)', 'text'],
  ['bairro', 'Bairro', 'text'],
];

// 29/12: o checklist (termo, identidade, empresa, carteira, certificado) acompanha o aviso em toda tela que o mostra.
export default function AvisoSplitAsaas({ compacto = false }) {
  const [info, setInfo] = useState(null);
  const carregar = useCallback(() => supabase.rpc('asaas_split_info').then(({ data, error }) => {
    if (error) { console.warn('[AvisoSplitAsaas]', error.message); return; }
    setInfo(data || null);
  }), []);
  useEffect(() => { carregar(); }, [carregar]);
  if (!info) return null;
  return (
    <>
      <CarteiraAsaas info={info} compacto={compacto} />
      {!(info.faltando || []).includes('papel_sem_comissao') && <ChecklistParceiroAsaas info={info} aoConferir={carregar} />}
    </>
  );
}

function CarteiraAsaas({ info, compacto }) {
  const [modo, setModo] = useState(null);          // null | 'informar' | 'criar_conta'
  const [wallet, setWallet] = useState('');
  const [conta, setConta] = useState({});
  const [enviando, setEnviando] = useState(false);
  const [erro, setErro] = useState('');
  const [feito, setFeito] = useState(null);      // { origem, ativa }
  const [trocando, setTrocando] = useState(false); // já tem carteira e pediu para trocar

  const caixa = { marginTop: 10, padding: compacto ? '8px 10px' : '10px 12px', borderRadius: 10, fontSize: 12, lineHeight: 1.55 };
  const campo = { width: '100%', boxSizing: 'border-box', padding: '7px 9px', border: '1px solid #bfdbfe', borderRadius: 8, fontSize: 13, marginTop: 3 };
  const botao = (primario) => ({ padding: '7px 12px', borderRadius: 8, border: primario ? 'none' : '1px solid #0D63DB', background: primario ? '#0D63DB' : '#fff', color: primario ? '#fff' : '#0D63DB', fontWeight: 700, fontSize: 12, cursor: enviando ? 'wait' : 'pointer' });

  const botaoTrocar = (
    <div style={{ marginTop: 6 }}>
      <button type="button" onClick={() => { setTrocando(true); setFeito(null); setModo(null); setErro(''); }}
        style={{ background: 'none', border: 'none', padding: 0, color: '#0D63DB', fontWeight: 700, fontSize: 12, cursor: 'pointer', textDecoration: 'underline' }}>
        Trocar conta Asaas
      </button>
    </div>
  );

  if (!trocando && ((feito && feito.ativa) || info.split_ativo)) {
    return (
      <div style={{ ...caixa, background: '#f0fdf4', border: '1px solid #bbf7d0', color: '#166534' }}>
        ⚡ <b>Sua conta Asaas está cadastrada.</b> As comissões de vendas pagas pelo Asaas caem na sua conta
        assim que o pagamento compensa, sem pedir saque. As que não puderem ir direto seguem o saque do dia 10.
        {(feito?.origem === 'subconta') && <> O Asaas vai mandar um e-mail para você criar a senha e enviar os documentos: <b>conclua esse passo</b> para a conta receber.</>}
        {botaoTrocar}
      </div>
    );
  }
  if (!trocando && ((feito && !feito.ativa) || info.em_conferencia)) {
    return (
      <div style={{ ...caixa, background: '#fffbeb', border: '1px solid #fde68a', color: '#92400e' }}>
        Sua carteira Asaas foi recebida e está <b>em conferência</b>: a equipe confere no Asaas se ela é do CNPJ validado
        da sua empresa. Assim que for liberada, as comissões passam a cair direto nela. Até lá, seguem no saque do dia 10.
        {botaoTrocar}
      </div>
    );
  }
  if (!trocando && info.tem_carteira) {
    return (
      <div style={{ ...caixa, background: '#fffbeb', border: '1px solid #fde68a', color: '#92400e' }}>
        Sua conta Asaas está cadastrada, mas pausada pela equipe. Fale com o suporte para reativar.
        {botaoTrocar}
      </div>
    );
  }

  async function enviar() {
    setErro(''); setEnviando(true);
    try {
      const corpo = modo === 'informar' ? { wallet_id: wallet } : conta;
      const r = await apiCall('/api/asaas', { method: 'POST', body: JSON.stringify({ action: 'parceiro_carteira', modo, ...(trocando ? { trocar: true } : {}), ...corpo }) });
      const j = await r.json().catch(() => ({}));
      if (!r.ok || !j?.ok) throw new Error(j?.error || 'Não foi possível cadastrar agora. Tente de novo em instantes.');
      setFeito({ origem: j.origem, ativa: !!j.ativa });
      setTrocando(false);
      setModo(null);
    } catch (e) { setErro(e.message); }
    finally { setEnviando(false); }
  }

  return (
    <div style={{ ...caixa, background: '#eff6ff', border: '1px solid #bfdbfe', color: '#1e3a8a' }}>
      {trocando ? (
        <>⚡ <b>Trocar a conta Asaas:</b> cadastre a nova conta que vai receber as comissões por split. A atual deixa de
        receber assim que a nova for cadastrada. Conta criada aqui pelo app vale na hora; Wallet ID informado passa pela
        conferência da equipe antes de receber (até lá, as comissões seguem no saque do dia 10).</>
      ) : (
        <>⚡ <b>Receba na hora:</b> com uma conta no Asaas, suas comissões de vendas pagas pelo Asaas caem direto
        na sua conta quando o pagamento compensa, sem esperar o dia 10.</>
      )}
      {!info.elegivel && (
        <div style={{ marginTop: 6 }}>
          Para receber direto na conta valem as <b>mesmas regras do saque</b>: a conta é da empresa (CNPJ) da qual você é sócio,
          com identidade validada e os termos atuais aceitos.
          {Array.isArray(info.faltando) && info.faltando.filter((f) => f !== 'papel_sem_comissao').length > 0 && (
            <> Falta: <b>{info.faltando.filter((f) => f !== 'papel_sem_comissao').join(', ')}</b>.</>
          )}
        </div>
      )}
      {info.elegivel && !modo && (
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginTop: 8 }}>
          <button type="button" style={botao(true)} onClick={() => setModo('criar_conta')}>{trocando ? 'Criar nova conta Asaas' : 'Criar minha conta Asaas'}</button>
          <button type="button" style={botao(false)} onClick={() => setModo('informar')}>{trocando ? 'Informar outro Wallet ID' : 'Já tenho conta Asaas'}</button>
          {trocando && <button type="button" style={botao(false)} onClick={() => { setTrocando(false); setErro(''); }}>Cancelar troca</button>}
        </div>
      )}
      {modo === 'informar' && (
        <div style={{ marginTop: 8 }}>
          <div style={{ fontSize: 11, color: '#475569', marginBottom: 4 }}>A conta precisa ser do CNPJ validado da sua empresa{info.cnpj ? ` (${info.cnpj})` : ''}. A equipe confere antes de liberar.</div>
          <label>Seu Wallet ID (no app do Asaas: Minha conta → Integrações → Wallet ID)
            <input style={campo} value={wallet} onChange={e => setWallet(e.target.value)} placeholder="ex.: 0a1b2c3d-4e5f-6789-abcd-ef0123456789" />
          </label>
        </div>
      )}
      {modo === 'criar_conta' && (
        <div style={{ marginTop: 8, display: 'grid', gridTemplateColumns: compacto ? 'minmax(0, 1fr)' : 'repeat(2, minmax(0, 1fr))', gap: 8 }}>
          {CAMPOS_CONTA.map(([k, rotulo, tipo]) => (
            <label key={k}>{rotulo}
              <input style={campo} type={tipo} value={conta[k] || ''} onChange={e => setConta(c => ({ ...c, [k]: e.target.value }))} />
            </label>
          ))}
          <div style={{ gridColumn: '1 / -1', fontSize: 11, color: '#475569' }}>
            A conta é criada no CNPJ validado da sua empresa{info.cnpj ? ` (${info.cnpj})` : ''} e no e-mail do seu login. O Asaas manda um e-mail para você criar a senha e enviar os documentos.
          </div>
        </div>
      )}
      {modo && (
        <div style={{ display: 'flex', gap: 8, marginTop: 8, alignItems: 'center', flexWrap: 'wrap' }}>
          <button type="button" style={botao(true)} disabled={enviando} onClick={enviar}>{enviando ? 'Enviando…' : modo === 'informar' ? 'Cadastrar carteira' : 'Criar conta e cadastrar'}</button>
          <button type="button" style={botao(false)} disabled={enviando} onClick={() => { setModo(null); setErro(''); }}>Voltar</button>
          {erro && <span style={{ color: '#b91c1c', fontWeight: 600 }}>{erro}</span>}
        </div>
      )}
      {info.link_afiliado && !modo && (
        <div style={{ marginTop: 6 }}>Prefere abrir a conta direto no site do Asaas?{' '}
          <a href={info.link_afiliado} target="_blank" rel="noopener noreferrer" style={{ color: '#0D63DB', fontWeight: 700 }}>Abrir conta no Asaas</a> e depois volte aqui em “Já tenho conta Asaas”.
        </div>
      )}
    </div>
  );
}
