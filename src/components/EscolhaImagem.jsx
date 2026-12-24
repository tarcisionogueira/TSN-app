import React from 'react';

// Escolha da Cláusula Oitava (uso de imagem e divulgação da operação) no aceite do termo de assessoria, de imóvel ou de
// veículo. Nenhuma opção vem marcada: o consentimento precisa ser livre (LGPD). `valor`: null = ainda não escolheu.
const OPCOES = [
  [true, 'Autorizo o uso do meu nome, imagem, voz e depoimento e a divulgação dos dados da operação.'],
  [false, 'Não autorizo.'],
];

export default function EscolhaImagem({ valor, onEscolher, escuro = false }) {
  const c = escuro ? { borda: '#334155', fundo: '#0f172a', texto: '#94a3b8', forte: '#cbd5e1' } : { borda: '#e2e8f0', fundo: '#f8fafc', texto: '#64748b', forte: '#0f172a' };
  return (
    <fieldset style={{ margin: escuro ? '0 0 18px' : 0, minWidth: 0, padding: '12px 16px', border: `1px solid ${c.borda}`, borderRadius: 12, background: c.fundo, fontSize: 12.5, color: c.texto, lineHeight: 1.6 }}>
      <legend style={{ padding: '0 6px', color: c.forte, fontWeight: 700 }}>Uso de imagem e divulgação da operação (Cláusula Oitava)</legend>
      <p style={{ margin: '0 0 8px' }}>A BidPro pode contar a sua história na revista, no site e nas redes? Recusar não muda nada no serviço, e você pode cancelar quando quiser. CPF, endereço completo e documentos nunca são divulgados.</p>
      {OPCOES.map(([v, texto]) => (
        <label key={String(v)} style={{ display: 'flex', gap: 10, alignItems: 'flex-start', cursor: 'pointer', padding: '6px 0', color: c.forte }}>
          <input type="radio" name="autoriza_imagem" checked={valor === v} onChange={() => onEscolher(v)} style={{ marginTop: 4, flexShrink: 0 }} />
          <span>{texto}</span>
        </label>
      ))}
    </fieldset>
  );
}
