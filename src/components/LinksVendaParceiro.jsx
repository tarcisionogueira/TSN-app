// Os dois links de venda do parceiro, um em cima do outro: página de venda e checkout direto (22/12, dono).
// `codigo`: quem já leu o código passa pronto; sem ele, é lido (ou gerado) no clique.
// `soParceiro`: só aparece para parceiro com aceite ou admin (página pública de venda).
import React, { useEffect, useState } from 'react';
import { Share2, CreditCard, Check } from 'lucide-react';
import { supabase } from '../utils/supabase';
import { useAuth } from '../contexts/AuthContext';
import { linkVenda, obterCodigoIndicacao, copiarTexto } from '../utils/linksVenda';

const OPCOES = [
  { destino: 'pagina', rotulo: 'Compartilhar página de venda', Icone: Share2 },
  { destino: 'checkout', rotulo: 'Compartilhar checkout direto', Icone: CreditCard },
];

export default function LinksVendaParceiro({ tipo, id, codigo = '', escuro = false, soParceiro = false, titulo = '', legenda = '', style }) {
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

  async function copiar(destino) {
    setOcupado(true); setErro('');
    try {
      const cod = codigo || await obterCodigoIndicacao(user.id, alvoId);
      if (await copiarTexto(linkVenda(tipo, id, cod, destino))) {
        setCopiado(destino); setTimeout(() => setCopiado(''), 2500);
      }
    } catch (e) {
      console.warn('[links de venda] codigo de indicacao:', e?.message || e);
      setErro('Não consegui gerar o seu link agora. Tente de novo.');
    } finally { setOcupado(false); }
  }

  const cores = escuro
    ? { fundo: 'rgba(255,255,255,0.10)', texto: '#fff', borda: 'rgba(255,255,255,0.22)', suave: 'rgba(255,255,255,0.65)' }
    : { fundo: '#f8fafc', texto: '#334155', borda: '#e2e8f0', suave: '#64748b' };
  return (
    <div style={style}>
      {titulo && <div style={{ fontSize: 13, fontWeight: 800, color: cores.texto, marginBottom: 8 }}>{titulo}</div>}
      <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
        {OPCOES.map(({ destino, rotulo, Icone }) => (
          <button key={destino} type="button" onClick={() => copiar(destino)} disabled={ocupado}
            style={{ width: '100%', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 7, padding: '9px 12px', borderRadius: 9, border: `1px solid ${cores.borda}`,
              background: copiado === destino ? '#065f46' : cores.fundo, color: copiado === destino ? '#fff' : cores.texto, fontSize: 12.5, fontWeight: 700, cursor: ocupado ? 'default' : 'pointer' }}>
            {copiado === destino ? <><Check size={14} /> Link copiado</> : <><Icone size={14} /> {rotulo}</>}
          </button>
        ))}
      </div>
      {erro && <div role="alert" style={{ fontSize: 12, color: escuro ? '#fecaca' : '#b91c1c', marginTop: 6 }}>{erro}</div>}
      {legenda && <div style={{ fontSize: 11.5, color: cores.suave, marginTop: 7, lineHeight: 1.5 }}>{legenda}</div>}
    </div>
  );
}
