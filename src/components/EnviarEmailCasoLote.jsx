import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { garantirRelatorioVeiculo, relatoriosImovelFaltando } from '../utils/relatorioProposta';
import { apiCall } from '../utils/apiCall';
import CampoEmails from './CampoEmails';
import RevisarTexto from './RevisarTexto';
import MatriculaAntesDoJuridico from './MatriculaAntesDoJuridico';
import { htmlDocumental, rotuloExecutado } from './DocumentalPDF';
import { htmlLaudo } from './LaudoPDF';

/**
 * "Enviar e-mail" — jurídico ou leiloeiro do lote, com um clique incluindo todos os
 * documentos (e os pessoais, se o cliente do caso for assessorado). Pedido do dono (20/09,
 * ampliado 21/09): usado em `Caso.jsx` (casoId — tem cliente, então confere assessorado),
 * `ImovelDetalhe.jsx` (imovelId — a tela do lote não é 1:1 com cliente, só os anexos do
 * lote) e `VeiculoDetalhe.jsx` (veiculoId — mesmo caso de imovelId, sem cliente único).
 * Mesmo componente, três pontos de entrada — evita cópias da mesma lógica de preview/envio
 * divergindo com o tempo.
 *
 * SEM CONTATO CADASTRADO: a maioria das fontes ainda não tem e-mail salvo (7 de 57 fontes
 * ativas, medido em 21/09) — o campo de e-mail aparece pra digitar na hora, e se o envio der
 * certo o contato é GRAVADO automaticamente (leiloeiro_contato/juridico_destinatarios) para
 * os próximos envios não pedirem de novo.
 *
 * ACESSO: só a equipe (staff) — o servidor (`api/enviar-email-caso.js`) é quem garante isso de
 * verdade; o `isStaff` do chamador aqui é só para não desenhar o botão para o cliente.
 */
const btnLocal = (color = '#0D63DB') => ({ padding: '10px 20px', background: color, color: 'white', border: 'none', borderRadius: 10, fontWeight: 700, fontSize: 13, cursor: 'pointer' });

export default function EnviarEmailCasoLote({ casoId, imovelId, veiculoId, imovel, cardStyle }) {
  const nav = useNavigate();
  const [emailPreview, setEmailPreview] = useState(null); // { destino, texto, destinatarioEmail, contatoDisponivel, ... }
  const [enviando, setEnviando] = useState(false);
  const [carregando, setCarregando] = useState(null); // 'juridico'|'leiloeiro'|null
  // Lista final de Para (25/09): os cadastrados vêm preenchidos e dá para tirar/pôr outros —
  // o escritório do jurídico tem 3 e-mails. Novos endereços ficam salvos se o envio der certo.
  const [emails, setEmails] = useState([]);
  // Relatórios do sistema marcados para ir ao jurídico (25/09): { documental: bool, laudo: bool }.
  const [incluirRel, setIncluirRel] = useState({ documental: false, laudo: false });
  const [msg, setMsg] = useState('');
  // 12/12 (dono): pasta ao jurídico só com os 2 relatórios; e, se pedir matrícula atualizada, o envio é AGENDADO.
  const [faltam, setFaltam] = useState(null); // { relatorios: [...], imovelId }
  const [matriculaAntes, setMatriculaAntes] = useState(null); // null | { pendente } | { modalidade, finalidade, cartorio, matricula }

  const corpoAlvo = () => (casoId ? { caso_id: casoId } : veiculoId ? { veiculo_id: veiculoId } : { imovel_id: imovelId });

  const abrirPreview = async (destino) => {
    setCarregando(destino);
    setMsg(''); setFaltam(null); setMatriculaAntes(null);
    try {
      const r = await apiCall('/api/enviar-email-caso', { method: 'POST', body: JSON.stringify({ ...corpoAlvo(), destino, action: 'preview' }) });
      const d = await r.json();
      if (!r.ok && d.faltam_relatorios) { setFaltam({ relatorios: d.faltam_relatorios, imovelId: d.imovel_id || imovelId }); setMsg(`Erro: ${d.error}`); return; }
      if (!r.ok) throw new Error(d.error || 'Falha ao montar o e-mail');
      setEmailPreview({ destino, ...d, chave: Date.now() });
      setIncluirRel({ documental: !!d.relatorios?.documental, laudo: !!d.relatorios?.laudo });
    } catch (e) {
      setMsg(`Erro: ${e.message}`);
    } finally {
      setCarregando(null);
    }
  };

  // Mesmo HTML do "Baixar PDF" da análise (htmlDocumental/htmlLaudo), montado aqui; vira PDF antes do envio
  // (relatoriosEmPdf). `cab` leva o que o documental extraiu (processo/matrícula).
  const montarRelatorios = () => {
    const rel = emailPreview?.relatorios;
    if (!rel) return undefined;
    const imovel = rel.imovel || {};
    const nome = imovel.nome || imovel.endereco || 'Imovel';
    const ext = rel.documental?.result?.extracao || {};
    const cab = { executado: rotuloExecutado(ext), processo: ext.numeroProcesso || '', matricula: ext.numeroMatricula || '' };
    const out = [];
    if (incluirRel.documental && rel.documental?.result) out.push({ nome: `Analise Documental - ${nome}`, html: htmlDocumental({ imovel, parecer: rel.documental.result, bidscore: null, cab }) });
    if (incluirRel.laudo && rel.laudo?.result) out.push({ nome: `Parecer Final - ${nome}`, html: htmlLaudo({ imovel, laudo: rel.laudo.result, cab }) });
    return out.length ? out : undefined;
  };

  // 12/11 (print do dono): o .html chegava ao advogado como CÓDIGO-FONTE na prévia do Gmail. Cada relatório
  // vira PDF no servidor (api/relatorio-pdf.js) antes do envio; o que falhar segue como .html e é AVISADO — o
  // relatório nunca some do e-mail, e quem envia sabe em que formato ele foi.
  const relatoriosEmPdf = async (lista) => {
    if (!lista?.length) return { relatorios: lista, falhas: [] };
    const falhas = [];
    let total = 0;
    const out = [];
    for (const rel of lista) {
      try {
        const r = await apiCall('/api/relatorio-pdf', { method: 'POST', body: JSON.stringify({ html: rel.html }) });
        const d = await r.json().catch(() => ({}));
        if (!r.ok || !d.pdf) throw new Error(d.error || `HTTP ${r.status}`);
        // O envio é uma função Edge (corpo até ~4 MB): passou disso, o excedente vai como .html.
        if (total + d.pdf.length > 3_500_000) throw new Error('anexos grandes demais para um envio');
        total += d.pdf.length;
        out.push({ nome: rel.nome, pdf: d.pdf });
      } catch (e) {
        console.error('[EnviarEmailCasoLote] PDF do relatório:', rel.nome, e?.message);
        falhas.push(`${rel.nome} (${e?.message || 'erro'})`);
        out.push(rel);
      }
    }
    return { relatorios: out, falhas };
  };

  // Matrícula atualizada pedida: nada sai agora. O corpo (com os relatórios já em PDF) fica guardado e o cron envia
  // quando a ONR entregar — depois de o cliente pagar, se houver cliente.
  const agendar = async () => {
    const m = matriculaAntes;
    if (!window.confirm(`Agendar o envio ao jurídico para depois da ${m.modalidade === 'inteiro_teor' ? 'certidão de inteiro teor' : 'matrícula de visualização'} (${m.matricula}, ${m.cartorio.nome})?\n\nO e-mail NÃO sai agora. O boleto das custas da ONR vai por e-mail a quem você vinculou (terceiro recebe também a cobrança do honorário); quando a matrícula chegar, a pasta vai sozinha com a matrícula do leiloeiro e a nova.`)) return;
    setEnviando(true); setMsg('');
    try {
      const { relatorios, falhas: falhasPdf } = await relatoriosEmPdf(montarRelatorios());
      const r = await apiCall('/api/juridico-agendar', { method: 'POST', body: JSON.stringify({
        acao: 'agendar', ...(casoId ? { caso_id: casoId } : { imovel_id: imovelId }), modalidade: m.modalidade, finalidade: m.finalidade,
        cartorio: m.cartorio, matricula: m.matricula, cliente_id: m.cliente_id ?? null, corpo: { texto: emailPreview.texto, emails, relatorios },
      }) });
      const d = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(d.error || `Erro ${r.status}`);
      const cob = d.cobranca
        ? ` Cobrança de ${d.rotulo.toLowerCase()} criada: ${d.whatsapp?.enviado ? 'enviada ao cliente no WhatsApp' : `o WhatsApp não saiu (${d.whatsapp?.motivo || 'sem motivo'}), mande o link: ${d.cobranca.link}`}.`
        : ' Sem honorário.';
      const bol = d.credito?.boleto ? ` Boleto da ONR de R$ ${Number(d.credito.boleto.valor).toFixed(2).replace('.', ',')} ${d.credito.email?.ok ? `enviado por e-mail para ${d.credito.email.para}` : `gerado, mas o e-mail não saiu (${d.credito.email?.erro || 'sem motivo'}): baixe pela tela`}.` : d.credito?.cobre ? ' O saldo da ONR já cobre: o pedido sai na próxima rodada.' : d.credito?.erro ? ` ⚠️ O boleto da ONR não saiu: ${d.credito.erro}` : '';
      setMsg(`🗓️ Envio ao jurídico agendado.${cob}${bol} Quando a matrícula chegar, a pasta sai sozinha e você recebe o aviso.${falhasPdf.length ? ` ⚠️ Sem PDF de: ${falhasPdf.join('; ')} (vai como .html).` : ''}`);
      setEmailPreview(null);
    } catch (e) {
      setMsg(`Erro: ${e.message}`);
    } finally {
      setEnviando(false);
    }
  };

  const enviar = async () => {
    if (!emailPreview) return;
    if (emailPreview.destino === 'juridico' && matriculaAntes?.modalidade) return agendar();
    setEnviando(true);
    setMsg('');
    try {
      const { relatorios, falhas: falhasPdf } = await relatoriosEmPdf(montarRelatorios());
      const r = await apiCall('/api/enviar-email-caso', { method: 'POST', body: JSON.stringify({ ...corpoAlvo(), destino: emailPreview.destino, action: 'enviar', texto: emailPreview.texto, emails, relatorios }) });
      const d = await r.json();
      if (!r.ok) throw new Error(d.error || 'Falha ao enviar o e-mail');
      if (d.semContato) { setMsg('Informe um e-mail válido — não há contato cadastrado para este destino ainda.'); return; }
      const base = `📨 E-mail enviado para ${d.destinatario} com ${d.anexos} anexo(s).${d.contatoSalvo ? ` ${d.contatosSalvos > 1 ? `${d.contatosSalvos} contatos salvos` : 'Contato salvo'} para os próximos envios.` : ''}${d.aviso ? ` ⚠️ ${d.aviso}` : ''}${falhasPdf.length ? ` ⚠️ Não consegui gerar o PDF de: ${falhasPdf.join('; ')} — foi como .html (abre no navegador).` : ''}`;
      setMsg(base);
      const eraLeiloeiro = emailPreview.destino === 'leiloeiro';
      setEmailPreview(null);
      // PROPOSTA AO LEILOEIRO → relatório(s) garantidos (30/09, pedido do dono). Veículo: gera em
      // segundo plano. Imóvel: o que faltar vai pela AUTO-SEQUÊNCIA da tela de análise
      // (mercadológico → documental → parecer final), a mesma do arremate atribuído.
      if (eraLeiloeiro && veiculoId) {
        const st = await garantirRelatorioVeiculo(veiculoId, (fim) => setMsg(`${base} ${fim === 'pronto' ? '✓ Relatório do veículo pronto.' : `Relatório do veículo não foi gerado: ${fim?.erro}`}`));
        if (st === 'gerando') setMsg(`${base} Gerando o relatório do veículo automaticamente (≈1 min).`);
      } else if (eraLeiloeiro && imovelId) {
        const faltam = await relatoriosImovelFaltando(imovelId);
        if (faltam?.length) {
          setMsg(`${base} Abrindo a geração automática dos relatórios que faltam (${faltam.join(', ')})…`);
          setTimeout(() => nav(`/analise?imovel=${encodeURIComponent(imovelId)}`, { state: { ...(imovel ? { imovel } : {}), autoGerar: true } }), 1500);
        }
      }
    } catch (e) {
      setMsg(`Erro: ${e.message}`);
    } finally {
      setEnviando(false);
    }
  };

  const podeEnviar = emailPreview && emails.length > 0 && !matriculaAntes?.pendente; // pendente = falta responder a pergunta da matrícula ou completar cartório/nº

  return (
    <div style={cardStyle}>
      <div style={{ fontSize: 15, fontWeight: 900, color: '#111', marginBottom: 4 }}>📧 Enviar e-mail</div>
      <div style={{ fontSize: 12, color: '#64748b', marginBottom: 12 }}>
        Um clique inclui todos os documentos do lote (e os documentos pessoais do cliente, se ele for assessorado). Escolha o destino:
      </div>
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
        <button onClick={() => abrirPreview('juridico')} disabled={carregando === 'juridico'} style={{ ...btnLocal('#0D63DB'), fontSize: 12, opacity: carregando === 'juridico' ? 0.6 : 1 }}>
          {carregando === 'juridico' ? 'Preparando…' : 'Enviar ao Jurídico'}
        </button>
        <button onClick={() => abrirPreview('leiloeiro')} disabled={carregando === 'leiloeiro'} style={{ ...btnLocal('#475569'), fontSize: 12, opacity: carregando === 'leiloeiro' ? 0.6 : 1 }}>
          {carregando === 'leiloeiro' ? 'Preparando…' : 'Enviar ao Leiloeiro deste lote'}
        </button>
      </div>

      {emailPreview && (
        <div style={{ marginTop: 14, padding: '14px', background: '#f8fafc', borderRadius: 10, border: '1px solid #e2e8f0' }}>
          <div style={{ fontSize: 12, fontWeight: 700, color: '#111', marginBottom: 6 }}>
            Prévia — {emailPreview.destino === 'juridico' ? 'Jurídico' : 'Leiloeiro deste lote'}
          </div>

          <div style={{ marginBottom: 10 }}>
            <div style={{ fontSize: 12, color: emailPreview.contatoDisponivel ? '#64748b' : '#b91c1c', marginBottom: 6 }}>
              {emailPreview.contatoDisponivel
                ? <><b>Confira quem vai receber</b> — veio do cadastro. Clique no <b>×</b> para tirar quem não deve receber; digite para incluir outro.</>
                : emailPreview.destino === 'juridico'
                  ? '⚠️ Nenhum e-mail cadastrado para o jurídico — digite (um ou vários; valem só para este envio).'
                  : '⚠️ Nenhum e-mail cadastrado para este destino ainda — digite (um ou vários; ficam salvos para os próximos envios):'}
            </div>
            <CampoEmails key={emailPreview.chave} valorInicial={emailPreview.destinatarios || (emailPreview.destinatarioEmail ? [emailPreview.destinatarioEmail] : [])}
              onChange={setEmails} autoFocus={!emailPreview.contatoDisponivel} sugestoes={emailPreview.sugestoes || []} />
            <div style={{ fontSize: 11, color: '#94a3b8', marginTop: 4 }}>
              Tab, Enter ou vírgula confirma cada endereço (ao terminar em .com.br confirma sozinho).
              {emailPreview.destino === 'juridico' && ' O que você digitar aqui vale só para este envio — não entra no cadastro do jurídico.'}
            </div>
          </div>

          {emailPreview.redator && (
            <div style={{ fontSize: 11.5, margin: '0 0 6px', color: emailPreview.redator.usado ? '#15803d' : '#92400e' }}>
              {emailPreview.redator.usado
                ? `✍️ Rascunho escrito no seu estilo, aprendido dos seus ${emailPreview.redator.exemplos} último(s) e-mail(s) a leiloeiros — revise antes de enviar.`
                : `Texto padrão (o redator não usou: ${emailPreview.redator.motivo}).`}
              {emailPreview.redator.usado && emailPreview.textoPadrao && (
                <button type="button" onClick={() => setEmailPreview(p => ({ ...p, texto: p.textoPadrao, redator: { ...p.redator, usado: false, motivo: 'você voltou ao texto padrão' } }))}
                  style={{ marginLeft: 8, background: 'none', border: 'none', color: '#0D63DB', fontWeight: 700, cursor: 'pointer', fontSize: 11.5 }}>usar texto padrão</button>
              )}
            </div>
          )}
          <textarea value={emailPreview.texto} onChange={e => setEmailPreview(p => ({ ...p, texto: e.target.value }))}
            spellCheck lang="pt-BR" rows={7} style={{ width: '100%', padding: 10, borderRadius: 8, border: '1px solid #e2e8f0', fontSize: 13, fontFamily: 'inherit', resize: 'vertical', boxSizing: 'border-box' }} />
          <RevisarTexto texto={emailPreview.texto} onAplicar={t => setEmailPreview(p => ({ ...p, texto: t }))} style={{ marginTop: 6 }} />
          <div style={{ fontSize: 11, color: '#64748b', marginTop: 8 }}>
            Anexos do lote ({emailPreview.anexosLote?.length || 0}): {emailPreview.anexosLote?.length ? emailPreview.anexosLote.join(', ') : '— nenhum documento do lote ainda —'}
          </div>
          {emailPreview.relatorios && (emailPreview.relatorios.documental || emailPreview.relatorios.laudo) ? (
            <div style={{ fontSize: 11.5, color: '#334155', marginTop: 6, display: 'flex', gap: 14, flexWrap: 'wrap' }}>
              <span style={{ color: '#64748b' }}>Relatórios do sistema:</span>
              {emailPreview.relatorios.documental && (
                <label style={{ cursor: 'pointer' }}><input type="checkbox" checked={incluirRel.documental} onChange={e => setIncluirRel(r => ({ ...r, documental: e.target.checked }))} /> Análise documental ({new Date(emailPreview.relatorios.documental.em).toLocaleDateString('pt-BR')})</label>
              )}
              {emailPreview.relatorios.laudo && (
                <label style={{ cursor: 'pointer' }}><input type="checkbox" checked={incluirRel.laudo} onChange={e => setIncluirRel(r => ({ ...r, laudo: e.target.checked }))} /> Parecer final ({new Date(emailPreview.relatorios.laudo.em).toLocaleDateString('pt-BR')})</label>
              )}
            </div>
          ) : emailPreview.destino === 'juridico' && (
            <div style={{ fontSize: 11, color: '#94a3b8', marginTop: 6 }}>Relatórios do sistema: nenhum concluído para este lote ainda.</div>
          )}
          {emailPreview.ehAssessorado && (
            <div style={{ fontSize: 11, color: '#64748b', marginTop: 4 }}>
              Documentos pessoais do cliente ({emailPreview.anexosPessoais?.length || 0}): {emailPreview.anexosPessoais?.length ? emailPreview.anexosPessoais.join(', ') : '— nenhum documento pessoal cadastrado ainda —'}
            </div>
          )}
          {emailPreview.destino === 'juridico' && !veiculoId && (casoId || imovelId) && (
            <MatriculaAntesDoJuridico casoId={casoId} imovelId={imovelId} onChange={setMatriculaAntes} />
          )}
          <div style={{ display: 'flex', gap: 8, marginTop: 12 }}>
            <button onClick={enviar} disabled={enviando || !podeEnviar} style={{ ...btnLocal('#059669'), fontSize: 12, opacity: (enviando || !podeEnviar) ? 0.6 : 1 }}>
              {enviando ? (matriculaAntes?.modalidade ? 'Gerando PDF e agendando…' : 'Gerando PDF e enviando…') : matriculaAntes?.semResposta ? 'Responda sobre a matrícula' : matriculaAntes?.modalidade ? 'Agendar envio após a matrícula' : 'Confirmar envio'}
            </button>
            <button onClick={() => setEmailPreview(null)} disabled={enviando} style={{ ...btnLocal('#94a3b8'), fontSize: 12 }}>Cancelar</button>
          </div>
        </div>
      )}

      {msg && <div style={{ marginTop: 10, fontSize: 12, color: msg.startsWith('Erro') ? '#b91c1c' : '#065f46' }}>{msg}</div>}
      {faltam?.imovelId && (
        <button onClick={() => nav(`/analise?imovel=${encodeURIComponent(faltam.imovelId)}`, { state: { ...(imovel ? { imovel } : {}), autoGerar: true } })}
          style={{ ...btnLocal('#7c3aed'), fontSize: 12, marginTop: 8 }}>
          Gerar {faltam.relatorios.join(' e ')} agora
        </button>
      )}
    </div>
  );
}
