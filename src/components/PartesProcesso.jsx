// Quem é quem no processo (dono, 15/12): partes, advogados de cada lado e juiz. A mesma leitura serve à tela e ao
// PDF, para os dois nunca divergirem. Os dados vêm de `result.partesProcesso` (api/_partes-processo.js).

const dataBR = (s) => { const m = String(s || '').match(/(\d{4})-(\d{2})-(\d{2})/); return m ? `${m[3]}/${m[2]}/${m[1]}` : ''; };
const advTxt = (a, variasPartes) => [
  a.nome,
  a.oab ? `(OAB ${a.oab})` : '',
  a.escritorio ? `· ${a.escritorio}` : '',
  variasPartes && a.de?.length ? `· por ${a.de.join(' e ')}` : '',
].filter(Boolean).join(' ');

/** Blocos prontos para exibir, ou null quando não há nada apurado. */
export function quadroPartes(p) {
  if (!p) return null;
  const lado = (l) => {
    if (!l || (!l.partes?.length && !l.advogados?.length)) return null;
    const resto = (l.total || 0) - l.partes.length;
    return {
      titulo: l.papel,
      nomes: l.partes.length ? l.partes.join('; ') + (resto > 0 ? ` e mais ${resto}` : '') : 'não consta nas publicações',
      advogados: (l.advogados || []).map((a) => advTxt(a, l.partes.length > 1)),
      semAdvogado: !l.advogados?.length,
    };
  };
  const lados = [lado(p.ativo), lado(p.passivo), lado(p.terceiros)].filter(Boolean);
  const semLado = (p.sem_lado || []).map((a) => advTxt(a, false));
  const j = p.juiz;
  if (!lados.length && !j && !semLado.length) return null;
  const onde = j?.base === 'documento' ? 'nome que consta nos documentos do leilão'
    : j?.data ? `assinou a decisão ou o edital publicado em ${dataBR(j.data)}` : '';
  return {
    lados,
    semLado,
    juiz: j ? { nome: j.nome, detalhe: [j.cargo !== 'Juiz(a)' ? j.cargo : '', onde].filter(Boolean).join(' · ') } : null,
    outrosJuizes: (p.outros_juizes || []).map((o) => `${o.nome} (${dataBR(o.data)})`),
    vara: [p.orgao, p.tribunal].filter(Boolean).join(' · '),
    temEscritorio: [p.ativo, p.passivo, p.terceiros].some((l) => l?.advogados?.some((a) => a.escritorio)),
    origem: p.fonte === 'documentos' ? 'Fonte: documentos do leilão.'
      : `Fonte: Diário de Justiça Eletrônico Nacional (CNJ)${p.fonte === 'djen+documentos' ? ' e documentos do leilão' : ''}${p.ultima_publicacao ? `, última publicação em ${dataBR(p.ultima_publicacao)}` : ''}.`,
  };
}
const AVISO_ESCRITORIO = 'O diário informa o nome e a OAB do advogado, não o escritório.';
const SEM_JUIZ = 'não consta nas publicações lidas';

export function PartesProcesso({ dados }) {
  const q = quadroPartes(dados);
  if (!q) return null;
  const rotulo = { fontSize: 10.5, fontWeight: 800, color: '#64748b', textTransform: 'uppercase', letterSpacing: 0.4 };
  const linha = { fontSize: 12.5, color: '#334155', lineHeight: 1.6, overflowWrap: 'anywhere' };
  return (
    <div style={{ background: '#f8fafc', border: '1px solid #e2e8f0', borderRadius: 10, padding: '12px 14px', display: 'flex', flexDirection: 'column', gap: 10 }}>
      <div style={{ fontSize: 13, fontWeight: 900, color: '#1e3a8a' }}>Partes, advogados e juiz</div>
      {q.lados.map((l) => (
        <div key={l.titulo}>
          <div style={rotulo}>{l.titulo}</div>
          <div style={{ ...linha, fontWeight: 700, color: '#0f172a' }}>{l.nomes}</div>
          {l.advogados.map((a) => <div key={a} style={linha}>Advogado(a): {a}</div>)}
          {l.semAdvogado && <div style={{ ...linha, color: '#94a3b8' }}>Advogado(a): {q.semLado.length ? 'ver a lista abaixo' : 'não consta nas publicações'}</div>}
        </div>
      ))}
      {q.semLado.length > 0 && (
        <div>
          <div style={rotulo}>Outros advogados no processo</div>
          <div style={{ ...linha, color: '#64748b' }}>O diário não informa qual parte cada um representa.</div>
          {q.semLado.map((a) => <div key={a} style={linha}>{a}</div>)}
        </div>
      )}
      <div>
        <div style={rotulo}>Juiz(a)</div>
        <div style={linha}><strong style={{ color: '#0f172a' }}>{q.juiz?.nome || SEM_JUIZ}</strong>{q.juiz?.detalhe ? ` · ${q.juiz.detalhe}` : ''}</div>
        {q.outrosJuizes.length > 0 && <div style={{ ...linha, color: '#64748b' }}>Também assinou: {q.outrosJuizes.join('; ')}</div>}
        {q.vara && <div style={{ ...linha, color: '#64748b' }}>{q.vara}</div>}
      </div>
      <div style={{ fontSize: 10.5, color: '#94a3b8', lineHeight: 1.5 }}>{q.origem}{q.temEscritorio ? '' : ` ${AVISO_ESCRITORIO}`}</div>
    </div>
  );
}

export function partesProcessoHtml(dados, esc) {
  const q = quadroPartes(dados);
  if (!q) return '';
  const rot = (t) => `<div style="font-size:9px;font-weight:800;color:#64748b;text-transform:uppercase;letter-spacing:.4px;margin-top:8px;">${esc(t)}</div>`;
  const lin = (t, cor = '#334155') => `<div style="font-size:11px;color:${cor};line-height:1.55;">${t}</div>`;
  return `
<div style="border:1px solid #e2e8f0;border-radius:10px;background:#f8fafc;padding:14px 16px;margin:12px 0;">
  <div style="font-size:11px;font-weight:900;text-transform:uppercase;letter-spacing:0.5px;color:#1e3a8a;">Partes, advogados e juiz</div>
  ${q.lados.map((l) => `<div class="av">${rot(l.titulo)}${lin(`<b>${esc(l.nomes)}</b>`, '#0f172a')}${l.advogados.map((a) => lin(`Advogado(a): ${esc(a)}`)).join('')}${l.semAdvogado ? lin(`Advogado(a): ${q.semLado.length ? 'ver a lista abaixo' : 'não consta nas publicações'}`, '#94a3b8') : ''}</div>`).join('')}
  ${q.semLado.length ? `<div class="av">${rot('Outros advogados no processo')}${lin('O diário não informa qual parte cada um representa.', '#64748b')}${lin(q.semLado.map(esc).join('; '))}</div>` : ''}
  <div class="av">${rot('Juiz(a)')}${lin(`<b>${esc(q.juiz?.nome || SEM_JUIZ)}</b>${q.juiz?.detalhe ? ` · ${esc(q.juiz.detalhe)}` : ''}`)}${q.outrosJuizes.length ? lin(`Também assinou: ${esc(q.outrosJuizes.join('; '))}`, '#64748b') : ''}${q.vara ? lin(esc(q.vara), '#64748b') : ''}</div>
  <div style="font-size:9px;color:#94a3b8;margin-top:8px;">${esc(q.origem)}${q.temEscritorio ? '' : ` ${AVISO_ESCRITORIO}`}</div>
</div>`;
}
