import React, { useEffect, useState } from 'react';
import { Landmark, ExternalLink, AlertTriangle } from 'lucide-react';
import { supabase } from '../utils/supabase';

/**
 * ITBI DA PREFEITURA (17/12, dono) — só equipe, na aba Registro do arremate. Mostra a ficha da cidade
 * (`prefeitura_itbi`): alíquota, canal da guia, contatos, documentos e prazo, e o ITBI estimado pela
 * base correta em leilão: o VALOR DA ARREMATAÇÃO (STJ Tema 1113), não o valor venal. A guia sai no nome do
 * arrematante e é paga direto à prefeitura — nunca passa pela BidPro.
 */
const brl = (v) => Number(v).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });

export default function ItbiPrefeitura({ cidade, uf, valorArrematacao }) {
  const [ficha, setFicha] = useState(undefined); // undefined = carregando · null = sem ficha
  const [erro, setErro] = useState('');

  useEffect(() => {
    if (!cidade || !uf) { setFicha(null); return; }
    let vivo = true;
    (async () => {
      const { data, error } = await supabase.from('prefeitura_itbi').select('*')
        .ilike('cidade', String(cidade).trim()).eq('uf', String(uf).trim().toUpperCase()).limit(1);
      if (!vivo) return;
      if (error) { setErro(error.message || 'falha ao ler a ficha'); setFicha(null); return; }
      setFicha(data?.[0] || null);
    })();
    return () => { vivo = false; };
  }, [cidade, uf]);

  const caixa = { border: '1px solid #e2e8f0', borderRadius: 12, padding: 12, background: '#fff', display: 'flex', flexDirection: 'column', gap: 6, fontSize: 13 };
  const titulo = (
    <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontWeight: 800, color: '#0f172a' }}>
      <Landmark size={16} color="#7c3aed" /> ITBI da prefeitura{cidade ? ` · ${cidade}/${uf || '?'}` : ''}
    </div>
  );
  if (ficha === undefined) return <div style={caixa}>{titulo}<span style={{ color: '#64748b' }}>Carregando…</span></div>;
  if (erro) return <div style={caixa}>{titulo}<span style={{ color: '#991b1b' }}>Não consegui ler a ficha de ITBI: {erro}</span></div>;
  if (!ficha) {
    return (
      <div style={caixa}>{titulo}
        <span style={{ color: '#92400e' }}>Sem ficha de ITBI para esta cidade ainda. Levantar alíquota, canal da guia, documentos, prazo e contato da secretaria de finanças.</span>
      </div>
    );
  }
  const aliq = Number(ficha.aliquota_pct);
  const valor = Number(valorArrematacao) || 0;
  const estimado = aliq > 0 && valor > 0 ? valor * aliq / 100 : null;
  const linha = (rot, v) => v ? <div><strong style={{ color: '#334155' }}>{rot}:</strong> <span style={{ color: '#475569' }}>{v}</span></div> : null;

  return (
    <div style={caixa}>
      {titulo}
      <div style={{ background: '#f5f3ff', borderRadius: 8, padding: '8px 10px' }}>
        <div><strong>Alíquota:</strong> {aliq > 0 ? `${aliq.toLocaleString('pt-BR')}%` : 'a confirmar'}{ficha.aliquota_obs ? <span style={{ color: '#64748b' }}> — {ficha.aliquota_obs}</span> : null}</div>
        <div style={{ marginTop: 4 }}>
          <strong>ITBI estimado:</strong>{' '}
          {estimado != null ? <>{brl(estimado)} <span style={{ color: '#64748b' }}>({aliq.toLocaleString('pt-BR')}% sobre a arrematação de {brl(valor)})</span></> : <span style={{ color: '#64748b' }}>{valor > 0 ? 'falta a alíquota' : 'informe o valor da arrematação'}</span>}
        </div>
        <div style={{ fontSize: 11.5, color: '#5b21b6', marginTop: 4 }}>
          Base em leilão = valor da arrematação (STJ, Tema 1113), não o valor venal. A guia sai no nome do arrematante e é paga direto à prefeitura.
        </div>
      </div>
      {ficha.alerta && (
        <div style={{ display: 'flex', gap: 6, background: '#fef2f2', color: '#991b1b', borderRadius: 8, padding: '6px 10px', fontSize: 12.5 }}>
          <AlertTriangle size={14} style={{ flexShrink: 0, marginTop: 2 }} /> {ficha.alerta}
        </div>
      )}
      {linha('Base na prefeitura', ficha.base_arrematacao)}
      {linha('Canal da guia', ficha.canal)}
      {ficha.link_guia && <a href={ficha.link_guia} target="_blank" rel="noopener noreferrer" style={{ color: '#0D63DB', fontWeight: 700, display: 'inline-flex', alignItems: 'center', gap: 4 }}><ExternalLink size={12} /> Abrir portal da guia</a>}
      {linha('E-mail', ficha.email)}
      {linha('Telefone', ficha.telefone)}
      {linha('Endereço', ficha.endereco)}
      {linha('Documentos', ficha.documentos)}
      {linha('Prazo', ficha.prazo)}
      <div style={{ fontSize: 11, color: ficha.verificado ? '#166534' : '#92400e' }}>
        {ficha.verificado ? 'Confirmado com a prefeitura' : 'Levantado em pesquisa pública — confirmar com a prefeitura antes de emitir a guia'}
        {ficha.fontes ? ` · Fontes: ${ficha.fontes}` : ''}
      </div>
    </div>
  );
}
