import React, { useState, useEffect } from 'react';
import { senhaForte } from '../lib/senha.js';
import { traduzErroAuth } from '../lib/erroAuth.js';
import { useNavigate, useLocation } from 'react-router-dom';
import { supabase } from '../utils/supabase';
import { Briefcase, Eye, EyeOff, Loader2, CheckCircle2, AlertCircle } from 'lucide-react';
import LogoB from '../components/LogoB';

const inp = {
  width: '100%', padding: '11px 14px', border: '1px solid #e2e8f0', borderRadius: 10,
  fontSize: 14, background: 'white', color: '#111111', boxSizing: 'border-box',
};
const lbl = { fontSize: 12, fontWeight: 700, color: '#475569', display: 'block', marginBottom: 6 };

export default function RedefinirSenha() {
  const nav = useNavigate();
  const loc = useLocation();
  const [senha, setSenha] = useState('');
  const [confirmar, setConfirmar] = useState('');
  const [showSenha, setShowSenha] = useState(false);
  const [loading, setLoading] = useState(false);
  const [erro, setErro] = useState('');
  const [sucesso, setSucesso] = useState(false);
  const [sessaoValida, setSessaoValida] = useState(null); // null=verificando, true, false

  useEffect(() => {
    let cancelado = false;

    // Pedido do dono (12/09): "simplifica pra só esse popup, sem a etapa intermediária". Quem
    // vem do link de acesso direto da inscrição na aula (api/live-inscrever.js) nunca digitou
    // senha própria — `perfis.senha_pendente` marca essa dívida (ver
    // supabase/migrations/perfis_senha_pendente.sql). Pra essa pessoa, a troca de senha formal
    // aqui embaixo é uma etapa a mais entre ela e o acervo que ela veio ver; o popup de
    // boas-vindas (SenhaPendenteModal, em /buscar) já pede a senha de um jeito mais simples e
    // convidativo, na própria tela de destino. Então em vez de mostrar o formulário, esta tela
    // vira um pass-through: confirma a sessão e manda direto pra lá. Quem chega aqui por um
    // "esqueci minha senha" de verdade (Login.jsx) tem `senha_pendente=false` — continua vendo
    // o formulário normal, sem nenhuma mudança de comportamento pra esse caso.
    async function aoConfirmarSessao(sessao) {
      if (!sessao?.user?.id) { if (!cancelado) setSessaoValida(true); return; }
      try {
        const { data } = await supabase.from('perfis').select('senha_pendente').eq('id', sessao.user.id).single(); // padrao-ok: data nulo (erro OU senha_pendente=false) cai no mesmo desfecho correto — mostrar o formulário normal; nunca pior que o comportamento antigo
        if (cancelado) return;
        // Compra pelo checkout rápido (13/12): o e-mail de acesso traz `destino` = a área do curso/ebook comprado.
        const destino = new URLSearchParams(loc.search).get('destino') || '';
        if (data?.senha_pendente) { nav(/^\/membros\/(curso|ebook)\/[0-9a-f-]{36}$/i.test(destino) ? destino : '/buscar', { replace: true }); return; }
      } catch { /* padrao-ok: leitura lançou — cai no formulário normal, nunca pior que antes */ }
      if (!cancelado) setSessaoValida(true);
    }

    // LINK DE ATIVAÇÃO COM CÓDIGO (11/11, api/ativar-conta.js): chega `?th=<hashed_token>&tipo=recovery` e
    // a verificação acontece AQUI, no navegador. O caminho antigo (o Supabase verificar e voltar com
    // `#access_token=` grudado na rota `#/redefinir-senha`) produzia dois `#` e o supabase-js descartava
    // a sessão — 1º teste real do desenvolvedor da Homio caiu em "Link inválido ou expirado".
    const th = new URLSearchParams(loc.search).get('th');
    if (th) {
      supabase.auth.verifyOtp({ token_hash: th, type: 'recovery' }).then(({ data, error }) => {
        if (cancelado) return;
        // Tira o código da barra de endereço (não fica no histórico nem em print de tela).
        window.history.replaceState(null, '', `${window.location.pathname}${window.location.search}#/redefinir-senha`);
        if (error || !data?.session) {
          console.warn('[redefinir-senha] verifyOtp recusou o código:', error?.message || 'sem sessão');
          setSessaoValida(false);
          return;
        }
        aoConfirmarSessao(data.session);
      });
    } else {
      // Supabase injeta a sessão automaticamente via hash fragment quando o usuário clica no link
      supabase.auth.getSession().then(({ data }) => {
        if (data?.session) aoConfirmarSessao(data.session);
        else if (!cancelado) setSessaoValida(false);
      });
    }

    // Ouve o evento PASSWORD_RECOVERY para quando o Supabase processa o hash
    const { data: { subscription } } = supabase.auth.onAuthStateChange((event, session) => {
      if (event === 'PASSWORD_RECOVERY') aoConfirmarSessao(session);
    });
    return () => { cancelado = true; subscription.unsubscribe(); };
  }, [nav, loc.search]);

  const handleRedefinir = async (e) => {
    e.preventDefault();
    setErro('');
    if (!senhaForte(senha)) {
      setErro('A senha deve ter ao menos 8 caracteres, com maiúscula, minúscula, número e caractere especial.');
      return;
    }
    if (senha !== confirmar) { setErro('As senhas não coincidem.'); return; }
    setLoading(true);
    try {
      const { error } = await supabase.auth.updateUser({ password: senha });
      if (error) throw error;
      // Desliga a dívida de "conta com senha aleatória" (ver perfis_senha_pendente.sql) —
      // sem isto, o SenhaPendenteModal continuaria pedindo senha pra quem já definiu a dela
      // por aqui. Best-effort: a senha JÁ foi trocada (o que importa), perder este UPDATE só
      // faz o popup voltar por engano uma vez — não derruba a troca de senha em si.
      // PRIMEIRA SENHA DE CONTA CRIADA POR NÓS (11/11, inscritos da Homio e da aula ao vivo): quem
      // chega aqui pelo link de ativação ainda tem `senha_pendente`. Para essa pessoa, deslogar e
      // mandar ao login era um passo à toa logo no primeiro contato — ela fica logada e segue para a
      // página inicial, onde os popups em fila pedem o cadastro (cidade, aceite dos termos) e, em
      // seguida, o questionário de perfil do investidor. Troca de senha comum segue como sempre.
      let eraAtivacao = false;
      try {
        const { data: { user: u } } = await supabase.auth.getUser();
        if (u?.id) {
          const { data: pf, error: errPf } = await supabase.from('perfis').select('senha_pendente').eq('id', u.id).maybeSingle();
          if (errPf) console.warn('[redefinir-senha] leitura de senha_pendente falhou:', errPf.message);
          eraAtivacao = pf?.senha_pendente === true;
          const { error: errUp } = await supabase.from('perfis').update({ senha_pendente: false }).eq('id', u.id);
          if (errUp) console.warn('[redefinir-senha] senha_pendente não desligou:', errUp.message);
        }
      } catch { /* padrao-ok: best-effort, ver comentário acima */ }
      setSucesso(eraAtivacao ? 'ativacao' : true);
      if (eraAtivacao) {
        setTimeout(() => nav('/'), 1500);
      } else {
        await supabase.auth.signOut();
        // Redireciona para o login automaticamente após redefinir a senha
        setTimeout(() => nav('/login'), 2500);
      }
    } catch (err) {
      // 21/08: só "new password should be different" era traduzido; senha-vazada e rate-limit
      // saíam CRUS em inglês. Reusa o tradutor compartilhado do Login (fonte única).
      setErro(traduzErroAuth(err.message) || 'Erro ao redefinir senha.');
    }
    setLoading(false);
  };

  const senhaOk = senhaForte(senha);

  return (
    <div style={{ minHeight: '100vh', background: 'linear-gradient(135deg, #111111 0%, #1e3a5f 100%)', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 20 }}>
      <div style={{ background: 'white', borderRadius: 20, padding: '40px 36px', width: '100%', maxWidth: 420, boxShadow: '0 24px 60px rgba(0,0,0,0.3)' }}>

        {/* Logo clicável */}
        <button onClick={() => nav('/login')}
          style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 28, background: 'none', border: 'none', cursor: 'pointer', padding: 0 }}>
          <div style={{ background: '#0D63DB', borderRadius: 10, padding: '8px 10px' }}>
            <LogoB size={20} />
          </div>
          <div style={{ textAlign: 'left' }}>
            <div style={{ fontWeight: 900, fontSize: 16, color: '#111111', letterSpacing: '-0.5px' }}>BidPro Brasil</div>
            <div style={{ fontSize: 9, color: '#94a3b8', fontWeight: 700, letterSpacing: 2, textTransform: 'uppercase' }}>Leilão & Investimentos</div>
          </div>
        </button>

        {/* Verificando sessão */}
        {sessaoValida === null && (
          <div style={{ textAlign: 'center', padding: '20px 0', color: '#64748b' }}>
            <Loader2 size={32} style={{ animation: 'spin 1s linear infinite', margin: '0 auto 12px', display: 'block' }} />
            Verificando link...
          </div>
        )}

        {/* Link inválido ou expirado */}
        {sessaoValida === false && (
          <div style={{ textAlign: 'center', padding: '10px 0' }}>
            <AlertCircle size={48} color="#dc2626" style={{ margin: '0 auto 16px', display: 'block' }} />
            <h2 style={{ margin: '0 0 8px', fontWeight: 900, color: '#111111' }}>Link inválido ou expirado</h2>
            <p style={{ color: '#64748b', fontSize: 14, lineHeight: 1.6, marginBottom: 24 }}>
              O link de recuperação expirou ou já foi utilizado. Solicite um novo link.
            </p>
            <button onClick={() => nav('/login')}
              style={{ width: '100%', padding: '12px', background: '#0D63DB', color: 'white', border: 'none', borderRadius: 10, fontWeight: 700, fontSize: 14, cursor: 'pointer' }}>
              Voltar para o login
            </button>
          </div>
        )}

        {/* Formulário de nova senha */}
        {sessaoValida === true && !sucesso && (
          <>
            <h2 style={{ margin: '0 0 4px', fontWeight: 900, fontSize: 22, color: '#111111' }}>Nova senha</h2>
            <p style={{ margin: '0 0 24px', color: '#64748b', fontSize: 14 }}>Escolha uma senha segura para sua conta.</p>
            <form onSubmit={handleRedefinir} style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
              <div>
                <label style={lbl}>Nova senha</label>
                <div style={{ position: 'relative' }}>
                  <input
                    type={showSenha ? 'text' : 'password'}
                    value={senha}
                    onChange={e => setSenha(e.target.value)}
                    placeholder="Mínimo 8 caracteres"
                    required
                    autoFocus
                    style={{ ...inp, paddingRight: 44 }}
                  />
                  <button type="button" onClick={() => setShowSenha(p => !p)}
                    style={{ position: 'absolute', right: 12, top: '50%', transform: 'translateY(-50%)', background: 'none', border: 'none', cursor: 'pointer', color: '#94a3b8', padding: 0 }}>
                    {showSenha ? <EyeOff size={16} /> : <Eye size={16} />}
                  </button>
                </div>
              </div>
              <div>
                <label style={lbl}>Confirmar nova senha</label>
                <input
                  type={showSenha ? 'text' : 'password'}
                  value={confirmar}
                  onChange={e => setConfirmar(e.target.value)}
                  placeholder="Repita a senha"
                  required
                  style={{ ...inp, borderColor: confirmar && confirmar !== senha ? '#dc2626' : undefined }}
                />
                {confirmar && confirmar !== senha && (
                  <div style={{ fontSize: 12, color: '#dc2626', marginTop: 4 }}>As senhas não coincidem.</div>
                )}
              </div>
              {/* Indicador de força de senha */}
              {senha && (
                <div>
                  <div style={{ display: 'flex', gap: 4, marginBottom: 4 }}>
                    {[1,2,3,4].map(n => (
                      <div key={n} style={{
                        flex: 1, height: 4, borderRadius: 2,
                        background: senha.length >= n * 3
                          ? (senha.length >= 12 ? '#10b981' : senha.length >= 9 ? '#f59e0b' : '#ef4444')
                          : '#e2e8f0',
                      }} />
                    ))}
                  </div>
                  <div style={{ fontSize: 11, color: '#94a3b8' }}>
                    {senha.length < 8 ? 'Muito curta' : !senhaOk ? 'Falta maiúscula, número ou símbolo' : 'Forte'}
                  </div>
                </div>
              )}
              {erro && <div style={{ background: '#fef2f2', border: '1px solid #fecaca', borderRadius: 8, padding: '10px 14px', fontSize: 13, color: '#dc2626' }}>{erro}</div>}
              <button type="submit" disabled={loading || senha !== confirmar || !senhaOk}
                style={{ width: '100%', padding: '12px', background: '#0D63DB', color: 'white', border: 'none', borderRadius: 10, fontWeight: 700, fontSize: 14, cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 8, opacity: (loading || senha !== confirmar || !senhaOk) ? 0.6 : 1 }}>
                {loading ? <><Loader2 size={16} style={{ animation: 'spin 1s linear infinite' }} /> Salvando...</> : 'Salvar nova senha'}
              </button>
            </form>
          </>
        )}

        {/* Sucesso */}
        {sucesso && (
          <div style={{ textAlign: 'center', padding: '20px 0' }}>
            <CheckCircle2 size={48} color="#10b981" style={{ margin: '0 auto 16px', display: 'block' }} />
            <h2 style={{ margin: '0 0 8px', fontWeight: 900, color: '#111111' }}>{sucesso === 'ativacao' ? 'Conta ativada!' : 'Senha redefinida!'}</h2>
            <p style={{ color: '#64748b', fontSize: 14, lineHeight: 1.6, marginBottom: 24 }}>
              {sucesso === 'ativacao'
                ? 'Senha criada. Agora vamos completar o seu cadastro e conhecer o seu perfil de investidor…'
                : 'Sua senha foi alterada com sucesso. Redirecionando para o login…'}
            </p>
            <button onClick={() => nav(sucesso === 'ativacao' ? '/' : '/login')}
              style={{ width: '100%', padding: '12px', background: '#0D63DB', color: 'white', border: 'none', borderRadius: 10, fontWeight: 700, fontSize: 14, cursor: 'pointer' }}>
              {sucesso === 'ativacao' ? 'Continuar' : 'Ir para o login'}
            </button>
          </div>
        )}

        <style>{`@keyframes spin { to { transform: rotate(360deg); } }`}</style>
      </div>
    </div>
  );
}
