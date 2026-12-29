// Os dois links de venda do parceiro, um em cima do outro: página de venda e checkout direto (22/12, dono).
// Cada link pode ser copiado ou enviado pelo WhatsApp.
// `codigo`: quem já leu o código passa pronto; sem ele, é lido (ou gerado) no clique.
// `recolhido`: vira uma linha discreta que abre no clique (tela da aula, onde venda não pode competir com estudo).
// `escuro`: SÓ sobre fundo escuro; em cartão branco o texto some e sobram os botões verdes sem explicação (29/12).
// `soParceiro`: só aparece para parceiro com aceite ou admin (página pública de venda).
import React, { useEffect, useState } from 'react';
import { Share2, CreditCard, Check, MessageCircle } from 'lucide-react';
import { supabase } from '../utils/supabase';
import { useAuth } from '../contexts/AuthContext';
import { linkVenda, obterCodigoIndicacao, copiarTexto } from '../utils/linksVenda';

const OPCOES = [
  { destino: 'pagina', rotulo: 'Compartilhar página de venda', Icone: Share2 },
  { destino: 'checkout', rotulo: 'Compartilhar checkout direto', Icone: CreditCard },
];

export default function LinksVendaParceiro({ tipo, id, codigo = '', escuro = false, soParceiro = false, recolhido = false, titulo = '', legenda = '', nome = '', style }) {
  const { user, role, effectiveUserId } = useAuth();
  const alvoId = effectiveUserId || user?.id;
  const [parceiro, setParceiro] = useState(false);
  const [copiado, setCopiado] = useState('');
  const [ocupado, setOcupado] = useState(false);
  const [erro, setErro] = useState('');

  useEffect(() => {
    if (!soParceiro || !alvoId) { setParceiro(false); return undefined; }
    if (role === 'admin') { setParceiro(true); return undefined; }
    let vivo = true;
    supabase.from('perfis').select('parceiro_aceite_em').eq('id', alvoId).maybeSingle()
      .then(({ data, error }) => {
        if (error) console.warn('[links de venda] perfil ilegivel:', error.message);
        if (vivo) setParceiro(!!data?.parceiro_aceite_em);
      });
    return () => { vivo = false; };
  }, [soParceiro, alvoId, role]);

  if (!user || (soParceiro && !parceiro)) return null;

  async function compartilhar(destino, whatsapp) {
    // A janela abre ANTES da leitura do código: depois de um await o navegador a trataria como pop-up.
    const janela = whatsapp ? window.open('', '_blank') : null;
    setOcupado(true); setErro('');
    try {
      const cod = codigo || await obterCodigoIndicacao(user.id, alvoId);
      const link = linkVenda(tipo, id, cod, destino);
      if (whatsapp) {
        const url = `https://wa.me/?text=${encodeURIComponent(nome ? `${nome}\n${link}` : link)}`;
        if (janela) { janela.opener = null; janela.location.href = url; } else window.location.href = url;
      } else if (await copiarTexto(link)) {
        setCopiado(destino); setTimeout(() => setCopiado(''), 2500);
      }
    } catch (e) {
      janela?.close();
      console.warn('[links de venda] codigo de indicacao:', e?.message || e);
      setErro('Não consegui gerar o seu link agora. Tente de novo.');
    } finally { setOcupado(false); }
  }

  const cores = escuro
    ? { fundo: 'rgba(255,255,255,0.10)', texto: '#fff', borda: 'rgba(255,255,255,0.22)', suave: 'rgba(255,255,255,0.65)' }
    : { fundo: '#f8fafc', texto: '#334155', borda: '#e2e8f0', suave: '#64748b' };
  const conteudo = (
    <div style={recolhido ? { padding: '0 14px 14px' } : style}>
      {titulo && <div style={{ fontSize: 13, fontWeight: 800, color: cores.texto, marginBottom: 8 }}>{titulo}</div>}
      <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
        {OPCOES.map(({ destino, rotulo, Icone }) => (
          <div key={destino} style={{ display: 'flex', gap: 6 }}>
          <button type="button" onClick={() => compartilhar(destino, false)} disabled={ocupado}
            style={{ flex: 1, minWidth: 0, display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 7, padding: '9px 12px', borderRadius: 9, border: `1px solid ${cores.borda}`,
              background: copiado === destino ? '#065f46' : cores.fundo, color: copiado === destino ? '#fff' : cores.texto, fontSize: 12.5, fontWeight: 700, cursor: ocupado ? 'default' : 'pointer' }}>
            {copiado === destino ? <><Check size={14} /> Link copiado</> : <><Icone size={14} /> {rotulo}</>}
          </button>
          <button type="button" onClick={() => compartilhar(destino, true)} disabled={ocupado}
            title="Enviar pelo WhatsApp" aria-label={`Enviar pelo WhatsApp: ${destino === 'checkout' ? 'checkout direto' : 'página de venda'}`}
            style={{ flexShrink: 0, width: 42, display: 'flex', alignItems: 'center', justifyContent: 'center', borderRadius: 9, border: 'none', background: '#16a34a', color: '#fff', cursor: ocupado ? 'default' : 'pointer' }}>
            <MessageCircle size={17} />
          </button>
          </div>
        ))}
      </div>
      {erro && <div role="alert" style={{ fontSize: 12, color: escuro ? '#fecaca' : '#b91c1c', marginTop: 6 }}>{erro}</div>}
      {legenda && <div style={{ fontSize: 11.5, color: cores.suave, marginTop: 7, lineHeight: 1.5 }}>{legenda}</div>}
    </div>
  );
  if (!recolhido) return conteudo;
  return (
    <details style={style}>
      <summary style={{ padding: '12px 14px', fontSize: 13, fontWeight: 700, color: cores.suave, cursor: 'pointer' }}>Indicar este {tipo === 'curso' ? 'curso' : 'título'}</summary>
      {conteudo}
    </details>
  );
}
