// PDF da ANÁLISE DOCUMENTAL E JURÍDICA (2º documento). Consolida o parecer do
// advogado-IA (situação registrária, ônus/gravames, ocupação, débitos, processo),
// o BidScore, o nível de risco, a evolução das consultas (CNJ/CNDT/CNIB/CENPROT/
// certidões) e as lacunas. Espelha a mecânica de impressão do LaudoPDF (iframe
// oculto → diálogo do navegador → "Salvar como PDF"), sem depender de pop-up.

import { imprimirHtml } from './pdfImprimir';
import { cabecalhoBidPro, ESTILOS_CABECALHO } from './pdfCabecalho';
import { notaMetodologicaTexto } from './NotaMetodologica';
import { partesProcessoHtml } from './PartesProcesso';

const esc = (s) => String(s == null ? '' : s)
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
  .replace(/"/g, '&quot;').replace(/'/g, '&#39;');

const brl = (v) => `R$ ${Number(v || 0).toLocaleString('pt-BR', { minimumFractionDigits: 0, maximumFractionDigits: 0 })}`;
const dataBR = (s) => { const m = String(s || '').match(/(\d{4})-(\d{2})-(\d{2})/); return m ? `${m[3]}/${m[2]}/${m[1]}` : (s || ''); };

const OCUP = {
  desocupado: 'Desocupado', proprietario: 'Ocupado pelo proprietário/devedor',
  locatario: 'Ocupado por locatário', posseiro: 'Ocupado por posseiro',
  comodato: 'Ocupado em comodato', invasao: 'Invasão', nao_consta: 'Não consta',
};

// CSS do documento (exportado para o PDF combinado reaproveitar).
/**
 * Executado com a situação de vida e a idade (22/10, pedido do dono — usufruto e eventualidades):
 * "Fulano · falecido (espólio)" ou "Fulano · 72 anos". Só acrescenta o que o documental apurou.
 */
export function rotuloExecutado(ext = {}) {
  const nome = String(ext.executadoNome || '').trim();
  if (!nome) return '';
  const extras = [];
  if (ext.executadoSituacaoVital === 'falecido') extras.push('falecido');
  if (Number(ext.executadoIdade) > 0 && ext.executadoSituacaoVital !== 'falecido') extras.push(`${ext.executadoIdade} anos`);
  return extras.length ? `${nome} · ${extras.join(' · ')}` : nome;
}

export const ESTILOS_DOCUMENTAL = `
  body{font-family:'Inter',sans-serif;font-size:12px;color:#0f172a;padding:22px;line-height:1.65;background:white;margin:0;-webkit-font-smoothing:antialiased;}
  @media print{body{padding:0;}@page{margin:9mm;size:A4;}.av{page-break-inside:avoid;}}
  .hdr{display:flex;justify-content:space-between;align-items:flex-start;border-bottom:3px solid #111111;padding-bottom:12px;margin-bottom:16px;}
  h2{font-size:13px;font-weight:900;text-transform:uppercase;border-bottom:2px solid #e2e8f0;padding-bottom:4px;margin:20px 0 8px;}
  h3{font-size:11.5px;font-weight:900;text-transform:uppercase;letter-spacing:0.5px;color:#111827;margin:12px 0 4px;}
  pre{white-space:pre-wrap;font-family:'Inter',sans-serif;font-size:12px;margin:0;line-height:1.75;color:#1e293b;}
  ul{margin:4px 0 0;padding-left:18px;} li{font-size:11.5px;color:#1e293b;line-height:1.65;margin-bottom:3px;}
  .sec{margin-bottom:10px;}
  .foot{margin-top:22px;padding-top:10px;border-top:1px solid #e2e8f0;font-size:9.5px;color:#94a3b8;line-height:1.55;}
` + ESTILOS_CABECALHO;

// Corpo (conteúdo do <body>) da análise documental — exportado para o PDF
// combinado. O gerador individual (gerarDocumentalPDF) empacota isto num
// documento completo e imprime.
export function corpoDocumental({ imovel: d = {}, parecer: P = {}, bidscore: sb = null, cab = {} }) {
  // 15/11 (arena, Fase 2): sem `nivelRisco` o PDF estampava "RISCO MÉDIO" — um veredito que ninguém deu.
  const risco = P.nivelRisco || 'nao_avaliado';
  // Espelha o veredito da TELA (Analise.jsx): quando o parecer é PRELIMINAR (fonte
  // externa como CNJ/DJEN indisponível, ou matrícula da Caixa pendente), o PDF não
  // pode estampar um risco definitivo — senão o cliente lê "risco médio" como
  // veredito fechado num relatório que o sistema ainda vai retentar sozinho.
  const R = P.preliminar
    ? { txt: 'ANÁLISE PRELIMINAR — AGUARDANDO CONFIRMAÇÃO', cor: '#3730a3', bg: '#e0e7ff', bd: '#4338ca' }
    : ({
      verde:    { txt: 'RISCO BAIXO',   cor: '#065f46', bg: '#d1fae5', bd: '#10b981' },
      amarelo:  { txt: 'RISCO MÉDIO',   cor: '#92400e', bg: '#fef3c7', bd: '#f59e0b' },
      vermelho: { txt: 'RISCO ALTO',    cor: '#b91c1c', bg: '#fee2e2', bd: '#ef4444' },
    }[risco] || { txt: 'RISCO NÃO AVALIADO', cor: '#475569', bg: '#f1f5f9', bd: '#94a3b8' });

  const corCamada = (n) => n >= 7 ? '#16a34a' : n >= 4 ? '#b45309' : '#dc2626';

  // BidScore (nota 0–10 + camadas)
  const bidscoreHtml = sb ? `
<div class="av" style="border:1px solid #e2e8f0;border-radius:10px;background:#f8fafc;padding:14px 16px;margin-bottom:14px;">
  <div style="display:flex;align-items:center;gap:12px;margin-bottom:10px;">
    <div style="width:46px;height:46px;border-radius:11px;background:${sb.cor};color:white;font-weight:900;font-size:19px;display:flex;align-items:center;justify-content:center;flex-shrink:0;">${sb.nota.toFixed(1)}</div>
    <div>
      <div style="font-size:13px;font-weight:900;color:#111;">BidScore</div>
      <div style="font-size:10.5px;color:#64748b;">Potencial de oportunidade (0 a 10)</div>
    </div>
  </div>
  ${(sb.camadas || []).map(c => `
    <div style="display:flex;align-items:center;gap:8px;margin:4px 0;">
      <div style="width:82px;font-size:10.5px;font-weight:700;color:#475569;">${esc(c.label)}</div>
      <div style="flex:1;height:7px;background:#e2e8f0;border-radius:20px;overflow:hidden;"><div style="width:${c.nota * 10}%;height:100%;background:${corCamada(c.nota)};border-radius:20px;"></div></div>
      <div style="width:60px;text-align:right;font-size:10.5px;color:#64748b;">${c.nota.toFixed(1)} ·${c.peso}%</div>
    </div>`).join('')}
</div>` : '';

  // Pontos de atenção
  const pa = P.pontosAtencao || {};
  const riscosLista = (Array.isArray(P.riscos) ? P.riscos : []).filter((r) => r && r.severidade !== 'informativo');
  const paHtml = (pa.total > 0 || riscosLista.length > 0) ? `
<div class="av" style="margin-bottom:12px;font-size:12px;color:#334155;">
  ${pa.total > 0 ? `<strong>⚠ ${pa.total} ponto${pa.total > 1 ? 's' : ''} de atenção</strong>` : `<strong>⚠ Pontos de atenção</strong>`}
  ${pa.altos > 0 ? ` · <span style="color:#b91c1c;font-weight:700;">${pa.altos} alta${pa.altos > 1 ? 's' : ''}</span>` : ''}
  ${pa.medios > 0 ? ` · <span style="color:#b45309;font-weight:700;">${pa.medios} média${pa.medios > 1 ? 's' : ''}</span>` : ''}
  ${/* 29/11 (arena #488): o PDF só tinha a CONTAGEM. Mesma lista da tela (Analise.jsx): cada risco, se foi confirmado
       no documento ou está a confirmar, e — quando confirmado — a citação do documento. */ ''}
  ${riscosLista.slice(0, 12).map((r) => `
  <div style="font-size:10.5px;line-height:1.5;margin-top:4px;">
    <b style="color:${r.severidade === 'bloqueante' ? '#b91c1c' : '#92400e'};">${r.severidade === 'bloqueante' ? 'BLOQUEANTE' : 'Alerta'}</b>
    · <b>${esc(r.categoria || 'Risco')}</b>: ${esc(r.descricao || '')}
    <span style="font-size:9.5px;font-weight:700;color:${r.constaNaDoc === true ? '#047857' : '#b45309'};">· ${r.constaNaDoc === true ? 'confirmado no documento' : 'a confirmar (não consta no documento lido)'}</span>
    ${r.constaNaDoc === true && typeof r.trecho === 'string' && r.trecho.trim() ? `<div style="font-size:9.5px;color:#475569;font-style:italic;border-left:2px solid #cbd5e1;padding-left:6px;margin-top:1px;">“${esc(r.trecho.trim().slice(0, 240))}”</div>` : ''}
  </div>`).join('')}
</div>` : '';

  // Evolução das consultas (checklist)
  const checklistHtml = (Array.isArray(P.checklist) && P.checklist.length) ? `
<div class="av" style="border:1px solid #e2e8f0;border-radius:10px;background:#f8fafc;padding:14px 16px;margin:12px 0;">
  <div style="font-size:11px;font-weight:900;text-transform:uppercase;letter-spacing:0.5px;color:#475569;margin-bottom:2px;">Fontes e comprovantes das informações</div>
  <div style="font-size:9.5px;color:#94a3b8;margin-bottom:10px;">De onde vieram os dados deste relatório — documentos lidos e consultas públicas, com o comprovante de cada uma.</div>
  ${P.checklist.map(c => {
    const cor = c.status === 'feito' ? '#16a34a' : c.status === 'pendente' ? '#b45309' : '#94a3b8';
    const ic = c.status === 'feito' ? '✓' : c.status === 'pendente' ? '•' : '—';
    return `<div style="display:flex;gap:9px;align-items:flex-start;margin-bottom:7px;">
      <span style="color:${cor};font-weight:900;width:12px;flex-shrink:0;">${ic}</span>
      <div><div style="font-size:11.5px;font-weight:700;color:#111;">${esc(c.label)}</div>
      <div style="font-size:11px;color:#64748b;line-height:1.5;">${esc(c.detalhe)}</div></div>
    </div>`;
  }).join('')}
</div>` : '';

  // Certidões CAPTURADAS (o documento como o portal devolveu) — SEÇÃO FINAL, visualizável.
  const certDocs = Array.isArray(P.certidoesDocumentos) ? P.certidoesDocumentos.filter(c => c && c.url) : [];
  const certidoesDocsHtml = certDocs.length ? `
<div class="av" style="border:1px solid #e2e8f0;border-radius:10px;background:#f8fafc;padding:14px 16px;margin-top:14px;page-break-inside:avoid;">
  <div style="font-size:11px;font-weight:900;text-transform:uppercase;letter-spacing:0.5px;color:#475569;margin-bottom:4px;">Certidões das consultas (documentos do portal)</div>
  <div style="font-size:10px;color:#94a3b8;margin-bottom:10px;">Documentos obtidos diretamente dos portais públicos (CNDT, CNIB, CENPROT). Clique para visualizar.</div>
  ${certDocs.map(c => `<div style="border-top:1px solid #eef2f7;padding:7px 0;">
    <div style="font-size:11.5px;font-weight:700;color:#0f172a;">${esc(c.titulo)}</div>
    ${c.resumo ? `<div style="font-size:10.5px;color:#475569;">${esc(c.resumo)}</div>` : ''}
    <div style="font-size:10px;margin-top:2px;">📄 <a href="${esc(c.url)}" style="color:#1e3a8a;">Ver certidão do portal</a></div>
  </div>`).join('')}
</div>` : '';

  // Raio-X (condensado)
  const rx = P.raioX || {};
  const oc = rx.ocupacaoDetalhe || {}, fr = rx.fraudeExecucao || {}, db = rx.debitos || {}, cr = rx.cronogramaLeilao || {};
  const cad = (rx.cadeiaDominial || []).filter(a => a && (a.parte || a.evento));
  const cert = (rx.certidoesRecomendadas || []).filter(c => c && c.nome);
  const cron = [cr.primeiraPraca && `1ª praça: ${dataBR(cr.primeiraPraca)}`, cr.segundaPraca && `2ª praça: ${dataBR(cr.segundaPraca)}`, cr.prazoPagamento && `Pagamento: ${cr.prazoPagamento}`, cr.prazoEmbargos && `Embargos: ${cr.prazoEmbargos}`].filter(Boolean);
  const rxLinhas = [];
  if (fr.risco && fr.risco !== 'nenhum') rxLinhas.push(`<b>Fraude à execução:</b> ${esc(fr.risco)}${fr.motivo ? ` — ${esc(fr.motivo)}` : ''}`);
  if (oc.tipo && oc.tipo !== 'nao_consta') rxLinhas.push(`<b>Ocupação:</b> ${esc(OCUP[oc.tipo] || oc.tipo)}`);
  if (db.totalAssumidoArrematante > 0) rxLinhas.push(`<b>Débitos que você assume (propter rem):</b> ${brl(db.totalAssumidoArrematante)}`);
  else if (db.aLevantar) rxLinhas.push(`<b>Débitos propter rem:</b> a levantar (IPTU/condomínio)`);
  if (cron.length) rxLinhas.push(`<b>Cronograma:</b> ${cron.map(esc).join(' · ')}`);
  const raioXHtml = (rxLinhas.length || cad.length) ? `
<div class="av" style="border:1px solid #e2e8f0;border-radius:10px;background:#f8fafc;padding:14px 16px;margin:12px 0;">
  <div style="font-size:11px;font-weight:900;text-transform:uppercase;letter-spacing:0.5px;color:#1e3a8a;margin-bottom:8px;">Raio-X jurídico</div>
  ${rxLinhas.map(l => `<div style="font-size:11.5px;color:#334155;line-height:1.6;margin-bottom:3px;">${l}</div>`).join('')}
  ${cad.length ? `<div style="font-size:11px;color:#334155;margin-top:8px;"><b>Cadeia dominial (${cad.length}):</b><br/>${cad.slice(0, 10).map(a => `${esc(a.ato || '—')}${a.data ? ' · ' + dataBR(a.data) : ''}: ${esc([a.evento, a.parte].filter(Boolean).join(' — '))}`).join('<br/>')}</div>` : ''}
</div>` : '';

  // Certidões recomendadas — SEÇÃO FINAL do relatório (as que o arrematante deve
  // gerar antes do lance), com órgão, motivo e se sai grátis online.
  const certidoesHtml = cert.length ? `
<div class="av" style="border:1px solid #bfdbfe;background:#eff6ff;border-radius:10px;padding:14px 16px;margin-top:14px;page-break-inside:avoid;">
  <div style="font-size:11px;font-weight:900;text-transform:uppercase;letter-spacing:0.5px;color:#1e3a8a;margin-bottom:4px;">Certidões a gerar antes do lance</div>
  <div style="font-size:10px;color:#475569;margin-bottom:10px;">Documentos que confirmam a segurança da arrematação. As marcadas "online" saem grátis pela internet; as demais no órgão indicado.</div>
  ${cert.map(c => `<div style="border-top:1px solid #dbeafe;padding:7px 0;">
    <div style="font-size:11.5px;font-weight:700;color:#0f172a;">${esc(c.nome)}${c.online ? ' <span style="font-size:9px;font-weight:700;color:#047857;background:#d1fae5;border-radius:10px;padding:1px 7px;">online</span>' : ''}</div>
    ${c.orgao ? `<div style="font-size:10.5px;color:#475569;">Órgão: ${esc(c.orgao)}</div>` : ''}
    ${c.motivo ? `<div style="font-size:10.5px;color:#475569;line-height:1.5;">${esc(c.motivo)}</div>` : ''}
  </div>`).join('')}
</div>` : '';

  // Parecer (split por § SEÇÃO)
  const parecerHtml = (() => {
    const txt = String(P.parecer || '').trim();
    if (!txt) return '';
    const partes = txt.split(/§\s*SEÇÃO:/i).map(s => s.trim()).filter(Boolean);
    const secoes = partes.map(p => {
      const nl = p.indexOf('\n');
      const titulo = nl < 0 ? p : p.slice(0, nl);
      const corpo = nl < 0 ? '' : p.slice(nl);
      return `<div class="sec av"><h3>${esc(titulo.trim())}</h3>${corpo.trim() ? `<pre>${esc(corpo.trim())}</pre>` : ''}</div>`;
    }).join('');
    return `<h2>Parecer</h2>${secoes}`;
  })();

  // Lacunas
  const lac = Array.isArray(P.lacunas) ? P.lacunas.filter(Boolean) : [];
  const lacunasHtml = lac.length ? `
<div class="av" style="border:1px solid #fde68a;background:#fffbeb;border-radius:8px;padding:12px 14px;margin-top:12px;">
  <div style="font-size:11px;font-weight:900;text-transform:uppercase;color:#92400e;margin-bottom:6px;">Dados a confirmar (não constam na documentação)</div>
  <ul style="margin:0;padding-left:18px;">${lac.map(l => `<li style="color:#92400e;">${esc(l)}</li>`).join('')}</ul>
</div>` : '';

  // 22/12 (dono): tópico "Comparativo com a matrícula atualizada" (api/_comparar-matricula.js).
  const CM = P.comparativoMatricula;
  const dBr = (v) => { try { const x = new Date(String(v).length === 10 ? `${v}T12:00:00` : v); return isNaN(x) ? '' : x.toLocaleDateString('pt-BR'); } catch { return ''; } };
  const comparativoHtml = CM && CM.resumo ? `
<h2>Comparativo com a matrícula atualizada</h2>
<div class="av" style="border:1px solid #ddd6fe;background:#f5f3ff;border-radius:8px;padding:12px 14px;">
  <div style="font-size:10px;color:#6b7280;margin-bottom:6px;">Matrícula de ${esc(dBr(CM.nova && CM.nova.data) || '?')} comparada com ${CM.base && CM.base.origem === 'atos_do_relatorio' ? 'os atos lidos por este relatório (matrícula anterior não estava em arquivo)' : 'a matrícula lida por este relatório'}${CM.ultimoAtoAnterior || CM.ultimoAtoAtual ? ` · último ato: ${esc(CM.ultimoAtoAnterior || '?')} → ${esc(CM.ultimoAtoAtual || '?')}` : ''}.
  <strong style="color:#4c1d95;">${CM.mudou ? esc(({ mantem: 'Parecer mantido', melhora: 'Parecer melhora', piora: 'Parecer piora' })[CM.impactoParecer] || '') : 'Sem mudança na matrícula'}</strong></div>
  <p style="margin:0 0 6px;">${esc(CM.resumo)}</p>
  ${(CM.atosNovos || []).length ? `<ul style="margin:0 0 6px;padding-left:18px;">${CM.atosNovos.map(a => `<li><strong>${esc(a.ato || '—')}${a.data ? ` · ${esc(dBr(a.data))}` : ''}</strong>: ${esc(a.descricao)} <em>(impacto ${esc(a.impacto)})</em></li>`).join('')}</ul>` : ''}
  ${(CM.alteracoes || []).length ? `<ul style="margin:0 0 6px;padding-left:18px;">${CM.alteracoes.map(x => `<li>${esc(x)}</li>`).join('')}</ul>` : ''}
  ${CM.parecerAtualizado ? `<p style="margin:0 0 6px;"><strong>No parecer:</strong> ${esc(CM.parecerAtualizado)}${CM.nivelRiscoSugerido && CM.nivelRiscoSugerido !== P.nivelRisco ? ` <strong>Risco sugerido: ${esc(CM.nivelRiscoSugerido)}.</strong>` : ''}</p>` : ''}
  ${(CM.recomendacoes || []).length ? `<ul style="margin:0 0 6px;padding-left:18px;">${CM.recomendacoes.map(x => `<li>${esc(x)}</li>`).join('')}</ul>` : ''}
  ${CM.limitacoes ? `<div style="font-size:10px;color:#92400e;">Limitação: ${esc(CM.limitacoes)}</div>` : ''}
</div>` : '';

  const local = [d.cidade, d.estado].filter(Boolean).join('/');
  const geradoEm = (() => { try { return new Date(P.geradoEm || Date.now()).toLocaleDateString('pt-BR'); } catch { return new Date().toLocaleDateString('pt-BR'); } })();

  return `
${cabecalhoBidPro({
  titulo: 'Análise Documental e Jurídica',
  subtitulo: 'Leitura de documentos + processo',
  docSeq: 'Documento 2 de 3',
  imovel: d,
  matricula: cab.matricula || (P.extracao && P.extracao.numeroMatricula) || '',
  executado: cab.executado || rotuloExecutado(P.extracao || {}),
  processo: cab.processo || (P.extracao && P.extracao.numeroProcesso) || '',
  solicitante: cab.solicitante || {},
  geradoEm: P.geradoEm,
})}

<div class="av" style="border:2px solid ${R.bd};background:${R.bg};border-radius:8px;padding:12px 16px;text-align:center;margin-bottom:14px;">
  <div style="font-size:15px;font-weight:900;color:${R.cor};">${R.txt}</div>
  ${/* 15/11 (arena, Fase 2): a tela mostrava a CONFIANÇA (quanto do necessário foi lido) e o PDF não — o risco aparecia
       sem dizer sobre quanta documentação ele foi medido. */ ''}
  ${!P.preliminar && P.confianca ? `<div style="font-size:10px;font-weight:700;color:#475569;margin-top:3px;">Confiança da análise: ${esc(({ alta: 'alta', media: 'média', baixa: 'baixa' })[P.confianca] || P.confianca)}${P.confiancaMotivo ? ` — ${esc(String(P.confiancaMotivo).slice(0, 220))}` : ''}</div>` : ''}
  ${P.preliminar ? (() => {
    // Mesmo critério de esgotamento de src/pages/Analise.jsx (18/09) — `regenTentativas`/
    // `startedAt` só chegam aqui quando o chamador os inclui no objeto `parecer`; ausentes,
    // o fallback é 0/null e o texto se comporta como antes (nunca esgotado), sem regressão
    // para quem gera o PDF sem passar por esse merge.
    const tetoTentativas = P.preliminarMotivo === 'fontes_externas' ? 47 : 3;
    const criadoEm = P.startedAt || 0;
    const esgotado = (P.regenTentativas || 0) >= tetoTentativas || (criadoEm > 0 && (Date.now() - criadoEm) > 48 * 3600 * 1000);
    const motivoTxt = P.preliminarMotivo === 'fontes_externas'
      ? 'O processo no CNJ/DataJud e/ou os andamentos no DJEN não puderam ser confirmados agora (fonte pública indisponível). Os documentos já foram lidos.'
      : P.preliminarMotivo === 'matricula_caixa'
      ? 'A matrícula da Caixa ainda está sendo capturada automaticamente.'
      : 'Uma fonte ficou indisponível agora e não deu para concluir a leitura.';
    const rodape = esgotado
      ? 'Confirmado: a causa é a fonte externa, não o nosso sistema. As tentativas automáticas pararam — gere o PDF novamente após reconferir manualmente.'
      : 'O sistema tenta de novo automaticamente (a cada hora, por até 48h) — gere o PDF novamente após a confirmação.';
    return `<div style="font-size:10px;font-weight:600;color:${R.cor};opacity:0.9;margin-top:4px;">${motivoTxt} ${rodape}</div>`;
  })() : ''}
</div>

${bidscoreHtml}
${paHtml}
${checklistHtml}
${partesProcessoHtml(P.partesProcesso, esc)}
${raioXHtml}
${comparativoHtml}
${parecerHtml}
${lacunasHtml}
${certidoesHtml}
${certidoesDocsHtml}

<div style="margin-top:18px;border-top:1px solid #e2e8f0;padding-top:9px;">
  <div style="font-size:7.5px;font-weight:800;letter-spacing:.6px;text-transform:uppercase;color:#94a3b8;margin-bottom:4px;">Metodologia e ressalvas</div>
  <p style="font-size:7.5px;line-height:1.5;color:#94a3b8;margin:0;text-align:justify;">${esc(notaMetodologicaTexto('documental', P, null))}</p>
</div>

<div class="foot av">
  Esta análise documental e processual é gerada com apoio de inteligência artificial, a partir dos documentos disponíveis e de consultas públicas. Pode conter imprecisões e não substitui a análise de um profissional nem a verificação presencial. Recomendamos agendar a reunião com um analista BidPro e, uma vez aprovado, o laudo jurídico definitivo por advogado antes de qualquer lance.
  <div style="margin-top:4px;">BidPro Brasil · Documento gerado em ${geradoEm}.</div>
</div>
`;
}

// HTML completo do relatório, sem imprimir (25/09): o "Enviar ao Jurídico" anexa o MESMO
// documento que o "Baixar PDF" gera.
export function htmlDocumental(props) {
  const d = (props && props.imovel) || {};
  const html = `<!DOCTYPE html><html lang="pt-BR"><head>
<meta charset="UTF-8">
<title>Analise Documental BidPro Brasil, ${esc(d.nome || d.endereco || 'Imóvel')}</title>
<link href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500;700;900&display=swap" rel="stylesheet">
<style>${ESTILOS_DOCUMENTAL}</style></head><body>${corpoDocumental(props)}</body></html>`;
  return html;
}
export function gerarDocumentalPDF(props) {
  const d = (props && props.imovel) || {};
  imprimirHtml(htmlDocumental(props), `Analise Documental - ${(d.nome || d.endereco || 'Imovel')}`);
}

